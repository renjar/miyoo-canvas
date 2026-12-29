// @ts-check
import { ignoreExpectedError } from '@miyoo/schema/errors';
import { patch, read, StoreError, write } from './schema-backup.mjs';

/**
 * 内部中止信号：当纯函数 mutator 显式返回 `{ abort: true, decision }` 时，
 * 在文件锁内跳过落盘并向协调器交回未修改文档与不可变 decision。
 * @template TDoc
 * @template TDecision
 */
class AbortMutationSignal extends Error {
  /**
   * @param {TDoc} doc
   * @param {string | null} etag
   * @param {TDecision} decision
   */
  constructor(doc, etag, decision) {
    super('MUTATION_ABORTED');
    this.name = 'AbortMutationSignal';
    this.doc = doc;
    this.etag = etag;
    this.decision = decision;
  }
}

/**
 * 判定异常是否为可重试的乐观锁 ETAG 冲突。
 * @param {unknown} error
 * @returns {boolean}
 */
export function isEtagConflictError(error) {
  if (error instanceof StoreError && error.code === 'ETAG_CONFLICT') return true;
  if (error != null && typeof error === 'object') {
    return /** @type {{ code?: unknown }} */ (error).code === 'ETAG_CONFLICT';
  }
  return false;
}

/**
 * 校验纯函数 mutator 的返回契约：必须返回 `{ nextDoc, decision }` 或 `{ abort: true, decision }`。
 * @param {unknown} step
 * @returns {{ nextDoc?: any, decision: any, abort?: boolean }}
 */
function assertPureMutationStep(step) {
  if (step == null || typeof step !== 'object' || Array.isArray(step)) {
    throw new TypeError('mutator 必须返回纯结构对象 { nextDoc, decision } 或 { abort: true, decision }');
  }
  const candidate = /** @type {{ nextDoc?: unknown, decision?: unknown, abort?: unknown }} */ (step);
  if (candidate.abort === true) {
    return /** @type {{ nextDoc?: any, decision: any, abort: true }} */ (candidate);
  }
  if (!Object.hasOwn(candidate, 'nextDoc') || candidate.nextDoc === undefined) {
    throw new TypeError('mutator 未中止时必须返回包含 nextDoc 的纯结构对象 { nextDoc, decision }');
  }
  return /** @type {{ nextDoc: any, decision: any, abort?: boolean }} */ (candidate);
}

/**
 * 跨存储写协调器：在 `withInternalWrite` 窗口内执行重试循环，
 * 仅当落盘尝试真正成功返回后才把不可变 `{ persisted, doc, etag, decision, attempts }` 交给调用方触发后续 SQLite/SSE 副作用。
 *
 * @template TDoc
 * @template TDecision
 * @param {object} options
 * @param {((docs: string[], fn: () => Promise<any>) => Promise<any>) | null} [options.withInternalWrite]
 * @param {string[]} [options.docs]
 * @param {(attempt: number) => Promise<{ persisted?: boolean, doc: TDoc, etag: string | null, decision: TDecision }>} options.runAttempt
 * @param {number} [options.maxAttempts]
 * @param {(error: unknown) => boolean} [options.isRetryableError]
 * @returns {Promise<{ persisted: boolean, doc: TDoc, etag: string | null, decision: TDecision, attempts: number }>}
 */
export async function runPureDocumentMutation({
  withInternalWrite = null,
  docs = [],
  runAttempt,
  maxAttempts = 12,
  isRetryableError = isEtagConflictError,
}) {
  if (typeof runAttempt !== 'function') {
    throw new TypeError('runPureDocumentMutation 缺少 runAttempt 函数');
  }
  const attemptsLimit = Math.max(1, Number.isFinite(Number(maxAttempts)) ? Math.floor(Number(maxAttempts)) : 12);
  const executeLoop = async () => {
    for (let attempt = 0; attempt < attemptsLimit; attempt += 1) {
      try {
        const outcome = await runAttempt(attempt);
        return {
          persisted: outcome.persisted !== false,
          doc: outcome.doc,
          etag: outcome.etag ?? null,
          decision: outcome.decision,
          attempts: attempt + 1,
        };
      } catch (error) {
        if (isRetryableError(error) && attempt < attemptsLimit - 1) {
          continue;
        }
        throw error;
      }
    }
    throw new StoreError('LOCK_TIMEOUT', '并发更新文档重试耗尽');
  };

  if (typeof withInternalWrite === 'function') {
    const targetDocs = Array.isArray(docs) ? docs : [];
    return withInternalWrite(targetDocs, executeLoop);
  }
  return executeLoop();
}

/**
 * 面向项目 JSON 文档（如 changes.json / canvas.json / layout.json / annotations.json）的纯函数原子写协调器。
 * 强制 `mutator(currentDoc, context)` 返回 `{ nextDoc, decision }` 或 `{ abort: true, decision }`，
 * 严禁依赖外层可变闭包变量在 `ETAG_CONFLICT` 重试间泄漏状态；落盘窗口自动包裹 `withInternalWrite`。
 *
 * @template TDoc
 * @template TDecision
 * @param {object} options
 * @param {string} options.filePath
 * @param {string[]} [options.docs]
 * @param {((docs: string[], fn: () => Promise<any>) => Promise<any>) | null} [options.withInternalWrite]
 * @param {(() => TDoc) | null} [options.createInitialDoc]
 * @param {((doc: TDoc) => void) | null} [options.validateDoc]
 * @param {(currentDoc: TDoc, context: { etag: string | null, exists: boolean, attempt: number }) => Promise<{ nextDoc?: TDoc, decision: TDecision, abort?: boolean }> | { nextDoc?: TDoc, decision: TDecision, abort?: boolean }} options.mutator
 * @param {number} [options.maxAttempts]
 * @returns {Promise<{ persisted: boolean, doc: TDoc, etag: string | null, decision: TDecision, attempts: number }>}
 */
export async function mutateProjectDocument({
  filePath,
  docs = [],
  withInternalWrite = null,
  createInitialDoc = null,
  validateDoc = null,
  mutator,
  maxAttempts = 12,
}) {
  if (typeof filePath !== 'string' || !filePath) {
    throw new TypeError('mutateProjectDocument 缺少有效 filePath');
  }
  if (typeof mutator !== 'function') {
    throw new TypeError('mutateProjectDocument 缺少 mutator 函数');
  }

  return runPureDocumentMutation({
    withInternalWrite,
    docs,
    maxAttempts,
    runAttempt: async (attempt) => {
      const existing = await ignoreExpectedError(read(filePath), 'ENOENT', null);
      if (!existing) {
        if (typeof createInitialDoc !== 'function') {
          throw new StoreError('FILE_MISSING', `文档文件不存在: ${filePath}`);
        }
        const baseDoc = createInitialDoc();
        const step = assertPureMutationStep(
          await mutator(baseDoc, { etag: null, exists: false, attempt }),
        );
        if (step.abort === true) {
          return {
            persisted: false,
            doc: baseDoc,
            etag: null,
            decision: step.decision,
          };
        }
        validateDoc?.(step.nextDoc);
        const saved = await write(filePath, step.nextDoc, { expectedEtag: null });
        return {
          persisted: true,
          doc: saved.data,
          etag: saved.etag,
          decision: step.decision,
        };
      }

      /** @type {TDecision} */
      let attemptDecision = /** @type {any} */ (undefined);
      try {
        const saved = await patch(
          filePath,
          async (current) => {
            const step = assertPureMutationStep(
              await mutator(current, { etag: existing.etag, exists: true, attempt }),
            );
            if (step.abort === true) {
              throw new AbortMutationSignal(current, existing.etag, step.decision);
            }
            validateDoc?.(step.nextDoc);
            attemptDecision = step.decision;
            return step.nextDoc;
          },
          { expectedEtag: existing.etag },
        );
        return {
          persisted: true,
          doc: saved.data,
          etag: saved.etag,
          decision: attemptDecision,
        };
      } catch (error) {
        if (error instanceof AbortMutationSignal) {
          return {
            persisted: false,
            doc: error.doc,
            etag: error.etag,
            decision: error.decision,
          };
        }
        throw error;
      }
    },
  });
}
