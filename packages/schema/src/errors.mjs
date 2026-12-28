// @ts-check

/**
 * 判断未知值是否为 Promise / Thenable 对象。
 * @param {unknown} value
 * @returns {value is PromiseLike<unknown>}
 */
function isThenable(value) {
  return value != null
    && (typeof value === 'object' || typeof value === 'function')
    && typeof /** @type {{ then?: unknown }} */ (value).then === 'function';
}

/**
 * 判定错误对象是否命中预期的错误码集合（兼容 Node ErrnoException 与自定义 code 字段）。
 * @param {unknown} error
 * @param {string | Iterable<string>} codes
 * @returns {boolean}
 */
export function isExpectedErrorCode(error, codes) {
  if (error == null || (typeof error !== 'object' && typeof error !== 'function')) {
    return false;
  }
  const code = /** @type {{ code?: unknown }} */ (error).code;
  if (typeof code !== 'string' || code.length === 0) return false;
  if (typeof codes === 'string') return code === codes;
  if (codes instanceof Set) return codes.has(code);
  for (const candidate of codes) {
    if (candidate === code) return true;
  }
  return false;
}

/**
 * @template T
 * @template [F=undefined]
 * @overload
 * @param {PromiseLike<T>} fnOrPromise
 * @param {string | Iterable<string>} codes
 * @param {F} [fallback]
 * @returns {Promise<T | F>}
 */
/**
 * @template T
 * @template [F=undefined]
 * @overload
 * @param {() => T} fnOrPromise
 * @param {string | Iterable<string>} codes
 * @param {F} [fallback]
 * @returns {T extends PromiseLike<infer U> ? Promise<U | F> : T | F}
 */
/**
 * 受控忽略预期错误码：同步函数与 Promise 均支持。
 * 仅当错误码命中 `codes` 时返回 `fallback`，任何非预期错误（如 TypeError、SyntaxError、SQLITE_CORRUPT）均原样抛出或 rejected，绝不吞错。
 * @template T
 * @template [F=undefined]
 * @param {PromiseLike<T> | (() => T)} fnOrPromise
 * @param {string | Iterable<string>} codes
 * @param {F} [fallback]
 * @returns {any}
 */
export function ignoreExpectedError(fnOrPromise, codes, fallback = /** @type {F} */ (undefined)) {
  if (typeof fnOrPromise === 'function') {
    /** @type {unknown} */
    let result;
    try {
      result = fnOrPromise();
    } catch (error) {
      if (isExpectedErrorCode(error, codes)) return fallback;
      throw error;
    }
    if (isThenable(result)) {
      return Promise.resolve(result).catch((error) => {
        if (isExpectedErrorCode(error, codes)) return fallback;
        throw error;
      });
    }
    return result;
  }

  if (isThenable(fnOrPromise)) {
    return Promise.resolve(fnOrPromise).catch((error) => {
      if (isExpectedErrorCode(error, codes)) return fallback;
      throw error;
    });
  }

  throw new TypeError('ignoreExpectedError 需要传入函数或 Promise');
}

/**
 * 专用于 finally / close() / 临时文件回收等幂等清理阶段。
 * 捕获清理异常以避免阻断主清理链路，并在提供 `onUnexpected` 时透出错误供脱敏诊断。
 * @param {PromiseLike<unknown> | (() => unknown) | null | undefined} fnOrPromise
 * @param {((error: unknown) => void) | null} [onUnexpected]
 * @returns {void | Promise<void>}
 */
export function disposeQuietly(fnOrPromise, onUnexpected = null) {
  if (fnOrPromise == null) return undefined;
  const report = (/** @type {unknown} */ error) => {
    if (typeof onUnexpected === 'function') {
      onUnexpected(error);
    }
  };

  if (typeof fnOrPromise === 'function') {
    /** @type {unknown} */
    let result;
    try {
      result = fnOrPromise();
    } catch (error) {
      report(error);
      return undefined;
    }
    if (isThenable(result)) {
      return Promise.resolve(result).then(
        () => undefined,
        (error) => {
          report(error);
          return undefined;
        },
      );
    }
    return undefined;
  }

  if (isThenable(fnOrPromise)) {
    return Promise.resolve(fnOrPromise).then(
      () => undefined,
      (error) => {
        report(error);
        return undefined;
      },
    );
  }

  return undefined;
}

/**
 * 从 unknown 异常值安全提取可读错误消息（兼容 useUnknownInCatchVariables）。
 * @param {unknown} error
 * @param {string} [fallback]
 * @returns {string}
 */
export function formatErrorMessage(error, fallback = '未知错误') {
  if (error instanceof Error) {
    return error.message || error.name || fallback;
  }
  if (typeof error === 'string') {
    const trimmed = error.trim();
    return trimmed || fallback;
  }
  if (error && typeof error === 'object') {
    const msg = /** @type {{ message?: unknown }} */ (error).message;
    if (typeof msg === 'string' && msg.trim()) return msg.trim();
    const code = /** @type {{ code?: unknown }} */ (error).code;
    if (typeof code === 'string' && code.trim()) return code.trim();
  }
  if (error == null) return fallback;
  const text = String(error);
  return text && text !== '[object Object]' ? text : fallback;
}
