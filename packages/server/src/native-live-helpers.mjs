import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { buildToolExecEnv } from './surface-capture.mjs';

const execFileAsync = promisify(execFile);

export const FRAME_TIMEOUT_MS = 12_000;
export const INPUT_TIMEOUT_MS = 20_000;
export const TREE_TIMEOUT_MS = 25_000;
export const LAUNCH_TIMEOUT_MS = 35_000;
export const IOS_LAUNCH_RETRIES = 3;
export const IOS_LAUNCH_BACKOFF_MS = 1200;
export const IOS_FRESH_BOOT_LAUNCH_RETRIES = 4;
export const IOS_FRESH_BOOT_LAUNCH_BACKOFF_MS = 2000;
export const IOS_POST_LAUNCH_SETTLE_MS = 350;
export const IOS_LAUNCH_READY_MAX_WAIT_MS = 6000;
export const IOS_LAUNCH_READY_POLL_MS = 200;
export const IOS_MIN_READY_JPEG_BYTES = 28 * 1024;
export const MAX_FRAME_BYTES = 16 * 1024 * 1024;
export const DEFAULT_IDLE_HIBERNATE_MS = 300_000;
export const FRAME_COALESCE_TTL_MS = 70;
export const DEVICE_ID_RE = /^[A-Za-z0-9._:-]{1,128}$/;
export const BUNDLE_OR_APP_ID_RE = /^[A-Za-z0-9._-]{2,128}$/;
export const SCHEME_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\/[^\s]+$/;
export const ANDROID_ACTIVITY_RE = /^[A-Za-z0-9._$/]+$/;
export const HARMONY_ABILITY_RE = /^[A-Za-z0-9._]+$/;
export const ASCII_PRINTABLE_RE = /^[\x20-\x7E]+$/;

function defaultExecFile(cmd, args, options = {}) {
  return execFileAsync(cmd, args, {
    timeout: FRAME_TIMEOUT_MS,
    maxBuffer: MAX_FRAME_BYTES + 1024 * 1024,
    windowsHide: true,
    ...options,
    env: buildToolExecEnv(options.env ?? process.env),
  });
}

export function runCmd(execFileImpl, cmd, args, options = {}) {
  const fn = execFileImpl ?? defaultExecFile;
  return fn(cmd, args, { timeout: FRAME_TIMEOUT_MS, maxBuffer: MAX_FRAME_BYTES + 1024 * 1024, ...options });
}

export function pipeStdin(spawnImpl, cmd, args, text) {
  return new Promise((resolve, reject) => {
    const child = spawnImpl(cmd, args, {
      stdio: ['pipe', 'ignore', 'pipe'],
      env: buildToolExecEnv(process.env),
      windowsHide: true,
    });
    let stderr = '';
    child.stderr?.on?.('data', chunk => { stderr += chunk; });
    child.once('error', reject);
    child.once('close', code => {
      if (code === 0) resolve();
      else reject(new Error(`${cmd} exited with ${code}: ${stderr.trim()}`));
    });
    child.stdin.end(Buffer.from(text, 'utf8'));
  });
}

export function clamp01(value, fallback = 0.5) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(0, Math.min(1, num));
}

export function sanitizeLaunchArgs(raw) {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(item => typeof item === 'string' && item.trim() && !/[\r\n\0]/.test(item))
    .slice(0, 16);
}

export const computeFrameEtag = buffer => createHash('sha1').update(buffer).digest('hex').slice(0, 16);
export const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

/**
 * 轻量判断实时帧是否仍为冷启动纯黑/极简过渡帧（零外部依赖）。
 * 实测 604x1312 纯黑+状态栏 JPEG 通常 < 18KB，真实有 UI 页面通常 > 30KB；
 * 仅对 JPEG 启用字节阈值判定，非 JPEG 默认视为非空白以避免误判。
 */
export function isMostlyBlankLiveFrame(buffer, mime = 'image/jpeg') {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) return true;
  if (typeof mime === 'string' && mime.toLowerCase().includes('jpeg')) {
    return buffer.length < IOS_MIN_READY_JPEG_BYTES;
  }
  return false;
}

export const makeDeviceError = (message, manualGuides = [], extra = {}) => Object.assign(new Error(message), {
  code: extra.code ?? 'DEVICE_UNAVAILABLE',
  status: extra.status ?? 503,
  manualGuides,
});

export const createIdlePlatformState = platform => ({
  platform, phase: 'idle', message: '', deviceId: '', deviceName: '', bundleId: '', error: '', updatedAt: 0,
});

export function makeNotAttachedError(boardId) {
  return Object.assign(new Error(`画板 ${boardId} 尚未附着到共享模拟器`), { code: 'SESSION_NOT_ATTACHED', status: 404 });
}
