// @ts-check
import { createHash, timingSafeEqual } from 'node:crypto';
import { accessSync, constants, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { disposeQuietly } from '@miyoo/schema/errors';

/** @param {unknown} dirPath */
function isReadableDir(dirPath) {
  if (typeof dirPath !== 'string' || !dirPath.trim()) return false;
  try {
    if (!statSync(dirPath).isDirectory()) return false;
    accessSync(dirPath, constants.R_OK | constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * @param {unknown} execPath
 * @returns {boolean}
 */
function isStandardNodeExecPath(execPath) {
  if (typeof execPath !== 'string' || !execPath) return false;
  const base = path.basename(execPath.replaceAll('\\', '/')).toLowerCase();
  return base === 'node' || base === 'node.exe';
}

/**
 * 查找用于启动 `.mjs` 脚本的系统 `node` 可执行文件；非 Electron/Bun 宿主仅在 execPath 为标准 node 时直接复用。
 * Electron 宿主找不到系统 node 时允许回退 ELECTRON_RUN_AS_NODE=1；Bun AOT 宿主绝不回退自身二进制。
 * @param {{ execPath?: string, versions?: NodeJS.ProcessVersions | Record<string, any>, env?: NodeJS.ProcessEnv | Record<string, string | undefined>, platform?: string, checkExecutable?: (candidate: string) => boolean }} [options]
 */
export function findSystemNode({
  execPath = process.execPath,
  versions = process.versions,
  env = process.env,
  platform = process.platform,
  checkExecutable = (candidate) => {
    accessSync(candidate, constants.X_OK);
    return statSync(candidate).isFile();
  },
} = {}) {
  const isElectron = Boolean(/** @type {any} */ (versions)?.electron);
  const isBun = Boolean(/** @type {any} */ (versions)?.bun);
  if (!isElectron && !isBun && isStandardNodeExecPath(execPath)) {
    return { cmd: execPath, env: {}, how: 'execPath' };
  }
  const dirs = (env?.PATH || '').split(path.delimiter).filter(Boolean);
  const candidates = platform === 'win32' ? ['node.exe', 'node'] : ['node'];
  const searchDirs = platform === 'win32'
    ? dirs
    : [...dirs, '/usr/local/bin', '/opt/homebrew/bin'];
  for (const dir of searchDirs) {
    for (const binName of candidates) {
      const candidate = path.join(dir, binName);
      try {
        if (checkExecutable(candidate)) {
          return { cmd: candidate, env: {}, how: `PATH:${dir}` };
        }
      } catch { /* 尝试下一个目录。 */ }
    }
  }
  if (isElectron) {
    return { cmd: execPath, env: { ELECTRON_RUN_AS_NODE: '1' }, how: 'execPath+ELECTRON_RUN_AS_NODE' };
  }
  throw new Error(
    `未找到系统 node 可执行文件（当前宿主 ${execPath || 'unknown'} 非标准 Node 运行时），请安装 Node.js >= 22.13.0 并确保 node 在 PATH 中。`,
  );
}

/**
 * 解析可用的子进程 cwd：优先使用调用方传入且存在可读的目录，否则回退 fallbackDir（默认 homedir()）。
 * @param {string | undefined | null} preferredDir
 * @param {string} [fallbackDir]
 * @returns {string | undefined}
 */
export function resolveSafeCwd(preferredDir, fallbackDir = homedir()) {
  if (typeof preferredDir === 'string' && isReadableDir(preferredDir)) return preferredDir;
  if (isReadableDir(fallbackDir)) return fallbackDir;
  const home = homedir();
  if (isReadableDir(home)) return home;
  return undefined;
}

/**
 * 校验当前进程 cwd 是否有效；失效时自动切换至 fallbackDir（默认 homedir()），兜底异常不阻断启动。
 * @param {string} [fallbackDir]
 * @param {{ getCwd?: () => string, chdir?: (dir: string) => void }} [options]
 * @returns {{ changed: boolean, cwd: string | null }}
 */
export function ensureSafeProcessCwd(
  fallbackDir = homedir(),
  { getCwd = () => process.cwd(), chdir = dir => process.chdir(dir) } = {},
) {
  try {
    const current = getCwd();
    if (isReadableDir(current)) return { changed: false, cwd: current };
  } catch {
    // 当前工作目录已被清理或不可访问，继续尝试回退到安全目录。
  }
  const target = resolveSafeCwd(fallbackDir, homedir());
  if (!target) return { changed: false, cwd: null };
  try {
    chdir(target);
    return { changed: true, cwd: target };
  } catch {
    return { changed: false, cwd: null };
  }
}

/**
 * 常量时间字符串比对：任一参数非字符串或长度不一致时返回 `false`。
 * @param {unknown} provided
 * @param {unknown} expected
 * @returns {boolean}
 */
export function safeEqualText(provided, expected) {
  if (typeof provided !== 'string' || typeof expected !== 'string') return false;
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * 判断值是否为非数组普通对象。
 * @param {unknown} value
 * @returns {value is Record<string, any>}
 */
export function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/**
 * 根据 Orca 会话 ID 推导预期的 `orca-<12位hex>` Agent ID。
 * @param {string} sessionId
 * @returns {string}
 */
export function expectedOrcaAgentId(sessionId) {
  return 'orca-' + createHash('sha256').update(sessionId).digest('hex').slice(0, 12);
}

/**
 * 判断当前模块是否作为 CLI 入口脚本直接运行。
 * @param {string} moduleUrl
 * @param {string | undefined} [argv1]
 * @returns {boolean}
 */
export function isMainEntry(moduleUrl, argv1 = process.argv[1]) {
  if (!argv1) return false;
  try {
    return realpathSync(argv1) === realpathSync(fileURLToPath(moduleUrl));
  } catch {
    return path.resolve(argv1) === fileURLToPath(moduleUrl);
  }
}

/**
 * 创建轻量异步串行队列，保证后入任务等待前序任务结算后再执行。
 */
export function createSerialQueue() {
  /** @type {Promise<void>} */
  let tail = Promise.resolve();
  /**
   * @template T
   * @param {() => Promise<T> | T} task
   * @returns {Promise<T>}
   */
  return function enqueue(task) {
    const next = tail.then(task, task);
    tail = Promise.resolve(disposeQuietly(next));
    return next;
  };
}

const JSON_CONTENT_TYPE_RE = /^application\/json(?:\s*;\s*charset\s*=\s*(?:utf-8|"utf-8"))?$/i;

/**
 * 读取并严格解析 UTF-8 JSON 请求体；支持 Content-Type 校验、字节上限与自定义错误构造回调。
 * @param {any} request
 * @param {{ maxBytes?: number, requireJsonContentType?: boolean, onError?: (status: number, message: string, kind?: string) => any, contentTypeMessage?: string, tooLargeMessage?: string, invalidJsonStatus?: number, invalidJsonMessage?: string }} [options]
 * @returns {Promise<any>}
 */
export async function readJsonBody(
  request,
  {
    maxBytes = Infinity,
    requireJsonContentType = false,
    onError = (status, message) => Object.assign(new Error(message), { status }),
    contentTypeMessage = '请求体必须是 application/json',
    tooLargeMessage = '请求体过大',
    invalidJsonStatus = 422,
    invalidJsonMessage = '请求体不是有效的 UTF-8 JSON',
  } = {},
) {
  if (requireJsonContentType && !JSON_CONTENT_TYPE_RE.test(request.headers['content-type'] ?? '')) {
    throw onError(415, contentTypeMessage, 'content_type');
  }
  const tooLarge = () => onError(413, tooLargeMessage, 'too_large');
  if (Number(request.headers['content-length']) > maxBytes) throw tooLarge();
  const chunks = [];
  let length = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    length += chunk.length;
    if (length > maxBytes) throw tooLarge();
    chunks.push(chunk);
  }
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
  } catch {
    throw onError(invalidJsonStatus, invalidJsonMessage, 'invalid_json');
  }
}
