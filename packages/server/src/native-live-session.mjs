import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { normalizeNativePlatform } from '@miyoo/schema/surface-model';
import { createIdbCompanionPool } from './idb-companion-client.mjs';
import {
  buildToolExecEnv,
  parseAndroidUiAutomatorXml,
  parseHarmonyArkUiLayoutJson,
  parseIosAccessibilityTree,
  readImageDimensions,
} from './surface-capture.mjs';
import {
  autoPrepareSurface,
  cleanupSurfaceResources,
  selectIosSimulator,
} from './surface-doctor.mjs';
import {
  extractAdbAmStartError,
  extractCmdErrorText,
  isIosAppNotInstalledError,
  makeLaunchError,
  parseHdcTargets,
  parseSimctlAvailable,
} from './surface-doctor-plans.mjs';

const execFileAsync = promisify(execFile);
const FRAME_TIMEOUT_MS = 12_000;
const INPUT_TIMEOUT_MS = 20_000;
const TREE_TIMEOUT_MS = 25_000;
const LAUNCH_TIMEOUT_MS = 35_000;
const IOS_LAUNCH_RETRIES = 3;
const IOS_LAUNCH_BACKOFF_MS = 1200;
const IOS_FRESH_BOOT_LAUNCH_RETRIES = 4;
const IOS_FRESH_BOOT_LAUNCH_BACKOFF_MS = 2000;
const IOS_POST_LAUNCH_SETTLE_MS = 350;
const IOS_LAUNCH_READY_MAX_WAIT_MS = 6000;
const IOS_LAUNCH_READY_POLL_MS = 500;
const IOS_MIN_READY_JPEG_BYTES = 28 * 1024;
const MAX_FRAME_BYTES = 16 * 1024 * 1024;
const DEFAULT_IDLE_HIBERNATE_MS = 300_000;
const FRAME_COALESCE_TTL_MS = 70;
const DEVICE_ID_RE = /^[A-Za-z0-9._:-]{1,128}$/;
const BUNDLE_OR_APP_ID_RE = /^[A-Za-z0-9._-]{2,128}$/;
const SCHEME_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\/[^\s]+$/;
const ANDROID_ACTIVITY_RE = /^[A-Za-z0-9._$/]+$/;
const HARMONY_ABILITY_RE = /^[A-Za-z0-9._]+$/;
const ASCII_PRINTABLE_RE = /^[\x20-\x7E]+$/;

function defaultExecFile(cmd, args, options = {}) {
  return execFileAsync(cmd, args, {
    timeout: FRAME_TIMEOUT_MS,
    maxBuffer: MAX_FRAME_BYTES + 1024 * 1024,
    windowsHide: true,
    ...options,
    env: buildToolExecEnv(options.env ?? process.env),
  });
}

function runCmd(execFileImpl, cmd, args, options = {}) {
  const fn = execFileImpl ?? defaultExecFile;
  return fn(cmd, args, { timeout: FRAME_TIMEOUT_MS, maxBuffer: MAX_FRAME_BYTES + 1024 * 1024, ...options });
}

function pipeStdin(spawnImpl, cmd, args, text) {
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

function clamp01(value, fallback = 0.5) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(0, Math.min(1, num));
}

function sanitizeLaunchArgs(raw) {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(item => typeof item === 'string' && item.trim() && !/[\r\n\0]/.test(item))
    .slice(0, 16);
}

const computeFrameEtag = buffer => createHash('sha1').update(buffer).digest('hex').slice(0, 16);
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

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

function isIosAppTreeReady(raw, viewport) {
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    const rootList = Array.isArray(parsed) ? parsed : (parsed ? [parsed] : []);
    const root = rootList[0];
    if (!root || typeof root !== 'object') return false;
    const rootName = String(root.AXLabel || root.AXValue || root.label || root.name || root.title || '').trim();
    if (/^SpringBoard$/i.test(rootName)) return false;
    const tree = parseIosAccessibilityTree(raw, { viewport });
    return (tree?.nodes?.length ?? 0) >= 3;
  } catch {
    return false;
  }
}

const makeDeviceError = (message, manualGuides = [], extra = {}) => Object.assign(new Error(message), {
  code: extra.code ?? 'DEVICE_UNAVAILABLE',
  status: extra.status ?? 503,
  manualGuides,
});
const createIdlePlatformState = platform => ({
  platform, phase: 'idle', message: '', deviceId: '', deviceName: '', bundleId: '', error: '', updatedAt: 0,
});
function makeNotAttachedError(boardId) {
  return Object.assign(new Error(`画板 ${boardId} 尚未附着到共享模拟器`), { code: 'SESSION_NOT_ATTACHED', status: 404 });
}

/**
 * 每平台单共享模拟器/真机实时交互会话管理器。
 * - 同一平台最多只维持 1 个活跃会话，切换画板时复用同一台设备并自动卸载前一画板；
 * - 帧抓取合并并发请求、按 SHA-1 ETag 支持 304 零字节响应；
 * - 开机/启动过程按平台去重并在后台完成，不因客户端失焦取消而被中止；
 * - 空闲超过 `idleHibernateMs` 自动断开并关闭模拟器（绝不关闭物理 USB 真机）。
 */
export function createNativeLiveSessionManager({
  execFileImpl, spawnImpl = spawn, companionPool,
  idleHibernateMs = DEFAULT_IDLE_HIBERNATE_MS, checkIntervalMs = 60_000,
  waitReadyTimeoutMs, waitReadyPollMs = IOS_LAUNCH_READY_POLL_MS, frameReadyCheck,
} = {}) {
  const sessionsByPlatform = new Map();
  const lastLaunchedSignatureByDevice = new Map();
  const platformStates = new Map();
  const inflightBootByPlatform = new Map();
  const inflightAttachByPlatform = new Map();
  const boardTargetState = new Map();
  const iosCompanion = companionPool !== undefined
    ? companionPool
    : (execFileImpl ? null : createIdbCompanionPool({ spawnImpl }));
  let disposed = false;

  function setPlatformState(platform, patch) {
    const prev = platformStates.get(platform) ?? createIdlePlatformState(platform);
    const next = { ...prev, ...patch, platform, updatedAt: Date.now() };
    platformStates.set(platform, next);
    return next;
  }

  function getPlatformState(platform) {
    return { ...(platformStates.get(platform) ?? createIdlePlatformState(platform)) };
  }

  function getAllPlatformStates() {
    return {
      ios: getPlatformState('ios'),
      android: getPlatformState('android'),
      harmony: getPlatformState('harmony'),
    };
  }

  let hibernateTimer = null;
  if (Number.isFinite(idleHibernateMs) && idleHibernateMs > 0 && Number.isFinite(checkIntervalMs) && checkIntervalMs > 0) {
    hibernateTimer = setInterval(() => {
      if (disposed) return;
      const now = Date.now();
      for (const [platform, session] of sessionsByPlatform) {
        if (session.viewerCount > 0) continue;
        if (inflightBootByPlatform.has(platform) || inflightAttachByPlatform.has(platform)) continue;
        if (now - session.lastActivityAt < idleHibernateMs) continue;
        sessionsByPlatform.delete(platform);
        lastLaunchedSignatureByDevice.delete(session.deviceId);
        setPlatformState(platform, { phase: 'idle', message: '', error: '' });
        if (platform === 'ios') {
          void iosCompanion?.resetTarget?.(session.deviceId)?.catch?.(() => {});
        }
        void cleanupSurfaceResources({
          surface: platform,
          deviceId: session.deviceId,
          execFileImpl,
        }).catch(() => {});
      }
    }, checkIntervalMs);
    hibernateTimer.unref?.();
  }

  function findSessionByBoardId(boardId) {
    for (const session of sessionsByPlatform.values()) {
      if (session.boardId === boardId) return session;
    }
    return null;
  }

  function runSharedBoot(platform, { preferredDeviceId, bundleId } = {}) {
    const existing = inflightBootByPlatform.get(platform);
    if (existing) return existing;
    const onPhase = u => setPlatformState(platform, {
      phase: u.phase || 'booting_simulator', deviceId: u.deviceId || '', deviceName: u.deviceName || '',
      bundleId: bundleId || '', message: u.message || '', error: '',
    });
    setPlatformState(platform, {
      phase: 'booting_simulator', deviceId: preferredDeviceId || '', deviceName: '',
      bundleId: bundleId || '', message: `正在准备 ${platform === 'ios' ? 'iOS' : 'Android'} 模拟器…`, error: '',
    });
    const task = (async () => {
      try {
        const prep = await autoPrepareSurface({ surface: platform, deviceId: preferredDeviceId, bundleId, onPhase, execFileImpl, spawnImpl });
        if (!prep.ok || !prep.device?.id) {
          const errMsg = prep.message || `未找到可用 ${platform === 'ios' ? 'iOS' : 'Android'} 模拟器`;
          throw makeDeviceError(errMsg, prep.manualGuides ?? [], { code: prep.status === 'boot_timeout' ? 'BOOT_TIMEOUT' : 'DEVICE_UNAVAILABLE' });
        }
        if (platform === 'ios' && prep.action === 'booted_ios_simulator') {
          await iosCompanion?.resetTarget?.(prep.device.id)?.catch?.(() => {});
          lastLaunchedSignatureByDevice.delete(prep.device.id);
        }
        setPlatformState(platform, { deviceId: prep.device.id, deviceName: prep.device.name || prep.device.id, error: '' });
        return {
          id: prep.device.id, name: prep.device.name || prep.device.id, action: prep.action,
          freshlyBooted: prep.action === 'booted_ios_simulator' || prep.action === 'booted_android_emulator',
        };
      } catch (err) {
        const errMsg = err?.message || '模拟器启动失败';
        setPlatformState(platform, { phase: 'error', message: errMsg, error: errMsg });
        throw err;
      } finally {
        inflightBootByPlatform.delete(platform);
      }
    })();
    inflightBootByPlatform.set(platform, task);
    return task;
  }

  async function ensureDeviceOnline(platform, preferredDeviceId, { bundleId } = {}) {
    const safePreferred = preferredDeviceId && DEVICE_ID_RE.test(preferredDeviceId) ? preferredDeviceId : undefined;
    if (platform === 'ios') {
      const inflight = inflightBootByPlatform.get('ios');
      if (inflight) return inflight;
      try {
        const { stdout } = await runCmd(execFileImpl, 'xcrun', ['simctl', 'list', 'devices', 'available', '-j']);
        let parsed = parseSimctlAvailable(stdout);
        if (parsed.booted.length === 0 && parsed.available.length === 0) {
          const bootedRes = await runCmd(execFileImpl, 'xcrun', ['simctl', 'list', 'devices', 'booted', '-j']).catch(() => ({ stdout: '' }));
          const bootedOnly = parseSimctlAvailable(bootedRes.stdout).booted;
          if (bootedOnly.length > 0) parsed = { booted: bootedOnly, available: [] };
        }
        const { device: chosen, alreadyBooted } = await selectIosSimulator({ booted: parsed.booted, available: parsed.available, deviceId: safePreferred, bundleId, execFileImpl });
        if (chosen && alreadyBooted) return { id: chosen.id, name: chosen.name || chosen.id };
      } catch { /* 进入 shared boot */ }
      return runSharedBoot('ios', { preferredDeviceId: safePreferred, bundleId });
    }
    if (platform === 'android') {
      return inflightBootByPlatform.get('android') ?? runSharedBoot('android', { preferredDeviceId: safePreferred, bundleId });
    }
    try {
      const { stdout } = await runCmd(execFileImpl, 'hdc', ['list', 'targets']);
      const online = parseHdcTargets(stdout);
      const match = safePreferred ? online.find(d => d.id === safePreferred) : online[0];
      if (match) return match;
    } catch { /* 无 hdc */ }
    const msg = '未检测到在线的鸿蒙设备/模拟器，请先连接真机或启动 DevEco 模拟器';
    setPlatformState('harmony', { phase: 'error', message: msg, error: msg });
    throw makeDeviceError(msg);
  }

  async function runAdbAmStart(session, targetLabel, extraArgs) {
    try {
      const res = await runCmd(execFileImpl, 'adb', ['-s', session.deviceId, 'shell', 'am', 'start', ...extraArgs], { timeout: LAUNCH_TIMEOUT_MS });
      const amErr = extractAdbAmStartError(res?.stdout, res?.stderr);
      if (amErr) throw makeLaunchError(`在 Android 设备 ${session.deviceName} 上打开 ${targetLabel} 失败：${amErr}`, { detail: amErr });
    } catch (err) {
      if (err?.code === 'APP_LAUNCH_FAILED') throw err;
      const detail = extractCmdErrorText(err);
      throw makeLaunchError(`在 Android 设备 ${session.deviceName} 上打开 ${targetLabel} 失败：${detail || 'am start 执行失败'}`, { detail });
    }
  }

  async function withIosCompanion(fn, fallback) {
    if (iosCompanion?.isAvailable?.()) {
      try {
        return await fn();
      } catch { /* 回退到 idb CLI */ }
    }
    return fallback();
  }

  async function navigateOrLaunch(session, board, isTargetChanged, { freshlyBooted = false } = {}) {
    if (!isTargetChanged && !freshlyBooted) return;
    const source = board?.source ?? {};
    const scheme = typeof source.scheme === 'string' ? source.scheme.trim() : '';
    const bundleOrApp = typeof source.bundleId === 'string' && source.bundleId.trim()
      ? source.bundleId.trim() : (typeof source.appId === 'string' ? source.appId.trim() : '');
    const route = typeof source.route === 'string' ? source.route.trim() : '';
    const launchArgs = sanitizeLaunchArgs(source.liveAttach?.launchArgs);
    setPlatformState(session.platform, {
      phase: 'launching_app', deviceId: session.deviceId, deviceName: session.deviceName, bundleId: bundleOrApp,
      message: scheme ? '正在打开目标页面…' : (bundleOrApp ? `正在打开 ${bundleOrApp}…` : '正在准备目标页面…'), error: '',
    });
    if (session.platform === 'ios') {
      if (scheme && SCHEME_RE.test(scheme)) {
        try {
          await runCmd(execFileImpl, 'xcrun', ['simctl', 'openurl', session.deviceId, scheme], { timeout: LAUNCH_TIMEOUT_MS });
          lastLaunchedSignatureByDevice.set(session.deviceId, session.targetSignature);
        } catch (err) {
          const detail = extractCmdErrorText(err);
          throw makeLaunchError(`在模拟器 ${session.deviceName} 上打开目标页（${scheme}）失败：${detail || 'openurl 执行失败'}`, { detail });
        }
        return;
      }
      if (bundleOrApp && BUNDLE_OR_APP_ID_RE.test(bundleOrApp)) {
        const previousSig = lastLaunchedSignatureByDevice.get(session.deviceId);
        // 仅在切到不同目标画板/启动参数或刚冷启动时终止旧进程，重选同一画板直接拉回前台避免黑屏闪断
        const shouldTerminate = launchArgs.length > 0 && !freshlyBooted && previousSig !== undefined && previousSig !== session.targetSignature;
        const args = ['simctl', 'launch', ...(shouldTerminate ? ['--terminate-running-process'] : []), session.deviceId, bundleOrApp, ...launchArgs];
        const maxRetries = freshlyBooted ? IOS_FRESH_BOOT_LAUNCH_RETRIES : IOS_LAUNCH_RETRIES;
        const backoffMs = freshlyBooted ? IOS_FRESH_BOOT_LAUNCH_BACKOFF_MS : IOS_LAUNCH_BACKOFF_MS;
        let lastErr = null;
        let launched = false;
        for (let attempt = 0; attempt < maxRetries; attempt += 1) {
          try { await runCmd(execFileImpl, 'xcrun', args, { timeout: LAUNCH_TIMEOUT_MS }); launched = true; break; } catch (err) {
            lastErr = err;
            if (isIosAppNotInstalledError(extractCmdErrorText(err))) break;
            if (attempt < maxRetries - 1) await delay(backoffMs);
          }
        }
        if (!launched) {
          const detail = extractCmdErrorText(lastErr);
          const missing = isIosAppNotInstalledError(detail);
          throw makeLaunchError(
            missing ? `模拟器 ${session.deviceName} 未安装目标应用 ${bundleOrApp}，请先在该模拟器安装应用或切换已安装的模拟器`
              : `在模拟器 ${session.deviceName} 上启动应用 ${bundleOrApp} 失败：${detail || '未知错误'}`,
            { code: missing ? 'APP_NOT_INSTALLED' : 'APP_LAUNCH_FAILED', status: missing ? 422 : 500, detail },
          );
        }
        const needsReadyWait = Boolean(freshlyBooted || shouldTerminate || previousSig === undefined);
        lastLaunchedSignatureByDevice.set(session.deviceId, session.targetSignature);
        if (!execFileImpl && needsReadyWait) await delay(IOS_POST_LAUNCH_SETTLE_MS);
        return { needsReadyWait };
      }
      return;
    }
    if (session.platform === 'android') {
      if (scheme && SCHEME_RE.test(scheme)) return runAdbAmStart(session, `目标页（${scheme}）`, ['-a', 'android.intent.action.VIEW', '-d', scheme]);
      if (bundleOrApp && BUNDLE_OR_APP_ID_RE.test(bundleOrApp) && route && ANDROID_ACTIVITY_RE.test(route) && (route.includes('.') || route.includes('/'))) {
        return runAdbAmStart(session, `页面 ${bundleOrApp}/${route}`, ['-n', `${bundleOrApp}/${route}`]);
      }
      return;
    }
    if (bundleOrApp && BUNDLE_OR_APP_ID_RE.test(bundleOrApp) && route && HARMONY_ABILITY_RE.test(route)) {
      await runCmd(execFileImpl, 'hdc', ['-t', session.deviceId, 'shell', 'aa', 'start', '-b', bundleOrApp, '-a', route], { timeout: LAUNCH_TIMEOUT_MS }).catch(err => {
        const detail = extractCmdErrorText(err);
        throw makeLaunchError(`在鸿蒙设备 ${session.deviceName} 上启动 ${bundleOrApp}/${route} 失败：${detail || 'aa start 执行失败'}`, { detail });
      });
    }
  }

  async function doCaptureRaw(session) {
    if (session.platform === 'ios') {
      if (iosCompanion?.isAvailable?.()) {
        try {
          const shot = await iosCompanion.screenshot(session.deviceId, { quality: 0.65, scaleFactor: 0.5 });
          if (shot?.buffer?.length) return { buffer: shot.buffer, mime: shot.mime || 'image/jpeg' };
        } catch { /* 回退到 simctl io screenshot */ }
      }
      const tmp = path.join(os.tmpdir(), `miyoo-live-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`);
      try {
        await runCmd(execFileImpl, 'xcrun', ['simctl', 'io', session.deviceId, 'screenshot', '--type=jpeg', tmp], { encoding: 'buffer' });
        const buf = await readFile(tmp);
        return { buffer: buf, mime: 'image/jpeg' };
      } catch {
        const pngTmp = tmp.replace(/\.jpg$/, '.png');
        try {
          const { stdout } = await runCmd(execFileImpl, 'xcrun', ['simctl', 'io', session.deviceId, 'screenshot', '--type=png', pngTmp], { encoding: 'buffer' });
          const buf = await readFile(pngTmp).catch(() => stdout);
          return { buffer: Buffer.isBuffer(buf) ? buf : Buffer.from(buf ?? []), mime: 'image/png' };
        } finally {
          await rm(pngTmp, { force: true }).catch(() => {});
        }
      } finally {
        await rm(tmp, { force: true }).catch(() => {});
      }
    }
    if (session.platform === 'android') {
      const { stdout } = await runCmd(execFileImpl, 'adb', ['-s', session.deviceId, 'exec-out', 'screencap', '-p'], { encoding: 'buffer' });
      return { buffer: Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout ?? []), mime: 'image/png' };
    }
    const remote = '/data/local/tmp/miyoo-live.jpeg';
    const local = path.join(os.tmpdir(), `miyoo-hdc-live-${process.pid}-${Date.now()}.jpeg`);
    await mkdir(path.dirname(local), { recursive: true });
    try {
      await runCmd(execFileImpl, 'hdc', ['-t', session.deviceId, 'shell', 'snapshot_display', '-f', remote]);
      await runCmd(execFileImpl, 'hdc', ['-t', session.deviceId, 'file', 'recv', remote, local]);
      const buf = await readFile(local);
      return { buffer: buf, mime: 'image/jpeg' };
    } finally {
      await rm(local, { force: true }).catch(() => {});
      await runCmd(execFileImpl, 'hdc', ['-t', session.deviceId, 'shell', 'rm', '-f', remote]).catch(() => {});
    }
  }

  async function captureFrame({ boardId, force = false } = {}) {
    const session = findSessionByBoardId(boardId);
    if (!session) {
      const err = new Error(`画板 ${boardId} 尚未附着到共享模拟器`);
      err.code = 'SESSION_NOT_ATTACHED';
      err.status = 404;
      throw err;
    }
    const now = Date.now();
    session.lastActivityAt = now;
    if (!force && !session.dirty && session.lastFrameBuf && now - session.lastCapturedAt < FRAME_COALESCE_TTL_MS) {
      return { buffer: session.lastFrameBuf, mime: session.lastFrameMime, etag: session.lastFrameEtag, pixelSize: session.pixelSize };
    }
    if (session.inflightCapture) return session.inflightCapture;

    session.inflightCapture = (async () => {
      const { buffer, mime } = await doCaptureRaw(session);
      if (!buffer?.length) throw new Error('模拟器返回了空画面帧');
      try {
        const dims = readImageDimensions(buffer);
        session.pixelSize = { w: dims.width, h: dims.height };
      } catch { /* 保留上次已知尺寸 */ }
      const etag = computeFrameEtag(buffer);
      session.lastFrameBuf = buffer;
      session.lastFrameMime = mime;
      session.lastFrameEtag = etag;
      session.lastCapturedAt = Date.now();
      session.dirty = false;
      return { buffer, mime, etag, pixelSize: session.pixelSize };
    })();

    try {
      return await session.inflightCapture;
    } finally {
      session.inflightCapture = null;
    }
  }

  async function checkIosAppTreeReady(session) {
    if (session.platform !== 'ios' || !iosCompanion?.isAvailable?.() || typeof iosCompanion.accessibilityInfo !== 'function') return false;
    try { return isIosAppTreeReady(await iosCompanion.accessibilityInfo(session.deviceId), session.logicalViewport); } catch { return false; }
  }

  async function waitForReadyLaunchFrame(session) {
    const maxWaitMs = Number.isFinite(waitReadyTimeoutMs) && waitReadyTimeoutMs > 0 ? waitReadyTimeoutMs : IOS_LAUNCH_READY_MAX_WAIT_MS;
    const pollMs = Number.isFinite(waitReadyPollMs) && waitReadyPollMs >= 0 ? waitReadyPollMs : IOS_LAUNCH_READY_POLL_MS;
    const deadline = Date.now() + maxWaitMs;
    let lastFrame = null;
    while (true) {
      const frame = await captureFrame({ boardId: session.boardId, force: true }).catch(() => null);
      if (frame) {
        lastFrame = frame;
        const ready = typeof frameReadyCheck === 'function'
          ? Boolean(await Promise.resolve(frameReadyCheck(frame, session)).catch(() => false))
          : !isMostlyBlankLiveFrame(frame.buffer, frame.mime);
        if (ready || await checkIosAppTreeReady(session)) return frame;
      }
      if (Date.now() >= deadline) return lastFrame;
      if (pollMs > 0) await delay(Math.min(pollMs, Math.max(0, deadline - Date.now())));
    }
  }

  async function attach({ board, viewport } = {}) {
    const boardId = typeof board?.id === 'string' ? board.id.trim() : '';
    if (!boardId) throw new TypeError('attach 缺少 board.id');
    const platform = normalizeNativePlatform(board?.source?.platform, 'ios');
    const preferredDeviceId = board?.source?.liveAttach?.deviceId ?? undefined;
    const bundleOrApp = typeof board?.source?.bundleId === 'string' && board.source.bundleId.trim()
      ? board.source.bundleId.trim() : (typeof board?.source?.appId === 'string' ? board.source.appId.trim() : '');
    const launchArgs = sanitizeLaunchArgs(board?.source?.liveAttach?.launchArgs);
    const targetSignature = JSON.stringify([boardId, bundleOrApp, board?.source?.scheme || '', board?.source?.route || '', launchArgs]);
    boardTargetState.set(boardId, platform);
    const existingAttach = inflightAttachByPlatform.get(platform);
    if (existingAttach && existingAttach.targetSignature === targetSignature) return existingAttach.promise;
    const runAttach = async () => {
      const device = await ensureDeviceOnline(platform, preferredDeviceId, { bundleId: bundleOrApp }).catch(err => {
        setPlatformState(platform, { phase: 'error', message: err?.message || '模拟器启动失败', error: err?.message || '模拟器启动失败' });
        throw err;
      });
      const logicalViewport = {
        w: Number(viewport?.w ?? board?.w) > 0 ? Number(viewport?.w ?? board?.w) : 393,
        h: Number(viewport?.h ?? board?.h) > 0 ? Number(viewport?.h ?? board?.h) : 852,
      };
      const existing = sessionsByPlatform.get(platform);
      const isSameDevice = existing && existing.deviceId === device.id;
      const isTargetChanged = !isSameDevice || existing.targetSignature !== targetSignature;
      const session = isSameDevice ? existing : {
        boardId, platform, deviceId: device.id, deviceName: device.name, targetSignature, logicalViewport,
        pixelSize: { w: logicalViewport.w * 3, h: logicalViewport.h * 3 },
        lastTapPx: { x: Math.round(logicalViewport.w * 1.5), y: Math.round(logicalViewport.h * 1.5) },
        lastFrameBuf: null, lastFrameMime: 'image/jpeg', lastFrameEtag: null, lastCapturedAt: 0,
        dirty: true, inflightCapture: null, viewerCount: 0, lastActivityAt: Date.now(),
      };
      Object.assign(session, { boardId, targetSignature, logicalViewport, lastActivityAt: Date.now(), dirty: true });
      sessionsByPlatform.set(platform, session);
      const launchMeta = await navigateOrLaunch(session, board, isTargetChanged, { freshlyBooted: Boolean(device.freshlyBooted) }).catch(err => {
        const msg = err?.message || '打开目标应用失败';
        setPlatformState(platform, { phase: 'error', deviceId: session.deviceId, deviceName: session.deviceName, bundleId: bundleOrApp, message: msg, error: msg });
        throw err;
      });
      const shouldWaitReady = Boolean(session.platform === 'ios' && launchMeta?.needsReadyWait && (!execFileImpl || waitReadyTimeoutMs !== undefined || typeof frameReadyCheck === 'function'));
      const frame = shouldWaitReady ? await waitForReadyLaunchFrame(session) : await captureFrame({ boardId, force: true }).catch(() => null);
      setPlatformState(platform, { phase: 'streaming', deviceId: session.deviceId, deviceName: session.deviceName, bundleId: bundleOrApp, message: '', error: '' });
      return {
        ok: true, phase: 'streaming', boardId, platform, deviceId: session.deviceId, deviceName: session.deviceName,
        logicalViewport: session.logicalViewport, pixelSize: session.pixelSize, hasFrame: Boolean(frame), ...(frame ? { frameEtag: frame.etag } : {}),
      };
    };
    const promise = runAttach();
    inflightAttachByPlatform.set(platform, { targetSignature, promise });
    try { return await promise; } finally {
      if (inflightAttachByPlatform.get(platform)?.promise === promise) inflightAttachByPlatform.delete(platform);
    }
  }

  async function sendInput({ boardId, event } = {}) {
    const session = findSessionByBoardId(boardId);
    if (!session) throw makeNotAttachedError(boardId);
    if (!event || typeof event !== 'object') throw new Error('无效的输入事件');
    session.lastActivityAt = Date.now();
    session.lastInputAt = session.lastActivityAt;
    const toPt = (nx, ny) => [Math.round(clamp01(nx) * session.logicalViewport.w), Math.round(clamp01(ny) * session.logicalViewport.h)];
    const toPx = (nx, ny) => [Math.round(clamp01(nx) * session.pixelSize.w), Math.round(clamp01(ny) * session.pixelSize.h)];
    const inputOpts = { timeout: INPUT_TIMEOUT_MS };

    if (event.kind === 'tap') {
      if (session.platform === 'ios') {
        const [x, y] = toPt(event.x, event.y);
        await withIosCompanion(
          () => iosCompanion.tap(session.deviceId, x, y),
          () => runCmd(execFileImpl, 'idb', ['ui', 'tap', '--udid', session.deviceId, String(x), String(y)], inputOpts),
        );
      } else {
        const [x, y] = toPx(event.x, event.y);
        session.lastTapPx = { x, y };
        const cmd = session.platform === 'android'
          ? ['adb', ['-s', session.deviceId, 'shell', 'input', 'tap', String(x), String(y)]]
          : ['hdc', ['-t', session.deviceId, 'shell', 'uitest', 'uiInput', 'click', String(x), String(y)]];
        await runCmd(execFileImpl, cmd[0], cmd[1], inputOpts);
      }
      session.dirty = true;
      return { ok: true, kind: 'tap' };
    }

    if (event.kind === 'swipe') {
      const durationMs = Math.max(60, Math.min(1500, Math.round(Number(event.durationMs) || 180)));
      if (session.platform === 'ios') {
        const [x1, y1] = toPt(event.x1, event.y1);
        const [x2, y2] = toPt(event.x2, event.y2);
        const durationStr = (durationMs / 1000).toFixed(2);
        await withIosCompanion(
          () => iosCompanion.swipe(session.deviceId, x1, y1, x2, y2, Number(durationStr)),
          () => runCmd(execFileImpl, 'idb', ['ui', 'swipe', '--duration', durationStr, '--udid', session.deviceId, String(x1), String(y1), String(x2), String(y2)], inputOpts),
        );
      } else {
        const [x1, y1] = toPx(event.x1, event.y1);
        const [x2, y2] = toPx(event.x2, event.y2);
        const cmd = session.platform === 'android'
          ? ['adb', ['-s', session.deviceId, 'shell', 'input', 'swipe', String(x1), String(y1), String(x2), String(y2), String(durationMs)]]
          : ['hdc', ['-t', session.deviceId, 'shell', 'uitest', 'uiInput', 'swipe', String(x1), String(y1), String(x2), String(y2), '600']];
        await runCmd(execFileImpl, cmd[0], cmd[1], inputOpts);
      }
      session.dirty = true;
      return { ok: true, kind: 'swipe' };
    }

    if (event.kind === 'text') {
      const text = typeof event.text === 'string' ? event.text : '';
      if (!text || text.length > 200) throw new Error('文本长度须在 1–200 字符之间');
      if (session.platform === 'ios') {
        if (ASCII_PRINTABLE_RE.test(text)) {
          await withIosCompanion(
            () => iosCompanion.text(session.deviceId, text),
            () => runCmd(execFileImpl, 'idb', ['ui', 'text', '--udid', session.deviceId, '--', text], inputOpts),
          );
        } else {
          await pipeStdin(spawnImpl, 'xcrun', ['simctl', 'pbcopy', session.deviceId], text);
          await withIosCompanion(
            () => iosCompanion.key(session.deviceId, 25, { command: true }),
            () => runCmd(execFileImpl, 'idb', ['ui', 'key', '--command', '--udid', session.deviceId, '25'], inputOpts),
          );
        }
      } else if (session.platform === 'android') {
        if (!ASCII_PRINTABLE_RE.test(text)) throw new Error('Android 模拟输入暂仅支持 ASCII 字符，中文请直接在模拟器或真机输入法键入');
        await runCmd(execFileImpl, 'adb', ['-s', session.deviceId, 'shell', 'input', 'text', text.replaceAll(' ', '%s')], inputOpts);
      } else {
        await runCmd(execFileImpl, 'hdc', ['-t', session.deviceId, 'shell', 'uitest', 'uiInput', 'inputText', String(session.lastTapPx.x), String(session.lastTapPx.y), text], inputOpts);
      }
      session.dirty = true;
      return { ok: true, kind: 'text' };
    }

    if (event.kind === 'key') {
      const key = String(event.key ?? '');
      const keyMap = {
        ios: { Enter: '40', Backspace: '42' },
        android: { Enter: '66', Backspace: '67', Back: '4' },
        harmony: { Enter: '2054', Backspace: '2055', Back: '2' },
      };
      const code = keyMap[session.platform]?.[key];
      if (!code) throw new Error(`不支持的按键: ${key}`);
      if (session.platform === 'ios') {
        await withIosCompanion(
          () => iosCompanion.key(session.deviceId, Number(code)),
          () => runCmd(execFileImpl, 'idb', ['ui', 'key', '--udid', session.deviceId, code], inputOpts),
        );
      } else if (session.platform === 'android') {
        await runCmd(execFileImpl, 'adb', ['-s', session.deviceId, 'shell', 'input', 'keyevent', code], inputOpts);
      } else {
        await runCmd(execFileImpl, 'hdc', ['-t', session.deviceId, 'shell', 'uitest', 'uiInput', 'keyEvent', code], inputOpts);
      }
      session.dirty = true;
      return { ok: true, kind: 'key', key };
    }
    throw new Error(`不支持的输入事件类型: ${String(event.kind)}`);
  }

  async function syncTree({ boardId, nativeSurfaces } = {}) {
    const session = findSessionByBoardId(boardId);
    if (!session) throw makeNotAttachedError(boardId);
    session.lastActivityAt = Date.now();
    let tree = null;
    if (session.platform === 'ios') {
      const stdout = await withIosCompanion(
        () => iosCompanion.accessibilityInfo(session.deviceId),
        async () => (await runCmd(execFileImpl, 'idb', ['ui', 'describe-all', '--nested', '--udid', session.deviceId, '--json'], { timeout: TREE_TIMEOUT_MS })).stdout,
      );
      tree = parseIosAccessibilityTree(stdout, { viewport: session.logicalViewport });
    } else if (session.platform === 'android') {
      const dpr = session.logicalViewport.w > 0 ? session.pixelSize.w / session.logicalViewport.w : 2.75;
      try {
        await runCmd(execFileImpl, 'adb', ['-s', session.deviceId, 'shell', 'uiautomator', 'dump', '/sdcard/miyoo-live-ui.xml']);
        const { stdout } = await runCmd(execFileImpl, 'adb', ['-s', session.deviceId, 'shell', 'cat', '/sdcard/miyoo-live-ui.xml']);
        tree = parseAndroidUiAutomatorXml(stdout, { viewport: session.logicalViewport, dpr });
      } finally {
        await runCmd(execFileImpl, 'adb', ['-s', session.deviceId, 'shell', 'rm', '-f', '/sdcard/miyoo-live-ui.xml']).catch(() => {});
      }
    } else {
      const dpr = session.logicalViewport.w > 0 ? session.pixelSize.w / session.logicalViewport.w : 3;
      try {
        await runCmd(execFileImpl, 'hdc', ['-t', session.deviceId, 'shell', 'uitest', 'dumpLayout', '-p', '/data/local/tmp/miyoo-live-layout.json']);
        const { stdout } = await runCmd(execFileImpl, 'hdc', ['-t', session.deviceId, 'shell', 'cat', '/data/local/tmp/miyoo-live-layout.json']);
        tree = parseHarmonyArkUiLayoutJson(stdout, { viewport: session.logicalViewport, dpr });
      } finally {
        await runCmd(execFileImpl, 'hdc', ['-t', session.deviceId, 'shell', 'rm', '-f', '/data/local/tmp/miyoo-live-layout.json']).catch(() => {});
      }
    }
    if (tree && nativeSurfaces?.setUiTree) {
      nativeSurfaces.setUiTree(boardId, tree, { version: Date.now() });
    }
    return { ok: true, boardId, uiTree: tree, nodeCount: tree?.nodes?.length ?? 0 };
  }

  function subscribeFrames({ boardId, onFrame, onError } = {}) {
    const session = findSessionByBoardId(boardId);
    if (!session) throw makeNotAttachedError(boardId);
    let closed = false;
    let streamHandle = null;
    let pollTimer = null;
    let lastPushedEtag = '';
    session.viewerCount = (session.viewerCount || 0) + 1;
    session.lastActivityAt = Date.now();
    const emitFrame = (buffer, mime = 'image/jpeg') => {
      if (closed || !buffer?.length) return;
      const etag = computeFrameEtag(buffer);
      Object.assign(session, { lastActivityAt: Date.now(), lastFrameBuf: buffer, lastFrameMime: mime, lastFrameEtag: etag, lastCapturedAt: Date.now(), dirty: false });
      if (etag === lastPushedEtag) return;
      lastPushedEtag = etag;
      onFrame?.(buffer, mime, etag);
    };
    const startFallbackLoop = () => {
      if (closed) return;
      const tick = async () => {
        if (closed) return;
        try { const f = await captureFrame({ boardId, force: true }); emitFrame(f.buffer, f.mime); } catch (err) { if (!closed) onError?.(err); }
        if (!closed) {
          pollTimer = setTimeout(tick, Date.now() - (session.lastInputAt || 0) < 2500 ? 120 : 300);
          pollTimer.unref?.();
        }
      };
      void tick();
    };
    // 先立即推送首帧，确保静止屏幕也能 <100ms 出画面
    void captureFrame({ boardId, force: true }).then(f => emitFrame(f.buffer, f.mime)).catch(() => {}).finally(async () => {
      if (closed) return;
      if (session.platform === 'ios' && typeof iosCompanion?.openMjpegStream === 'function' && iosCompanion.isAvailable?.()) {
        try {
          streamHandle = await iosCompanion.openMjpegStream(session.deviceId, {
            fps: 24, quality: 0.62, scaleFactor: 0.5, onFrame: buf => emitFrame(buf, 'image/jpeg'),
            onError: () => { if (!closed) { streamHandle = null; startFallbackLoop(); } },
          });
          return;
        } catch { /* 回退到轻量轮询推流 */ }
      }
      startFallbackLoop();
    });
    return () => {
      if (closed) return;
      closed = true;
      session.viewerCount = Math.max(0, (session.viewerCount || 1) - 1);
      if (pollTimer) { clearTimeout(pollTimer); pollTimer = null; }
      streamHandle?.close?.();
      streamHandle = null;
    };
  }

  function detach({ boardId } = {}) {
    for (const [platform, session] of sessionsByPlatform) {
      if (session.boardId === boardId) {
        // 正在开机/启动目标页时不中止后台流程、不删会话，再次点击画板可直接秒连
        if (inflightBootByPlatform.has(platform) || inflightAttachByPlatform.has(platform)) {
          return { ok: true, detached: false, keptBooting: true, platform, deviceId: session.deviceId };
        }
        sessionsByPlatform.delete(platform);
        return { ok: true, detached: true, platform, deviceId: session.deviceId };
      }
    }
    return { ok: true, detached: false };
  }

  async function startSimulator({ platform, deviceId, bundleId } = {}) {
    if (platform !== 'ios' && platform !== 'android') {
      throw makeLaunchError(`不支持启动的平台：${String(platform)}`, { code: 'INVALID_PLATFORM', status: 400 });
    }
    const preferredDeviceId = deviceId && DEVICE_ID_RE.test(deviceId) ? deviceId : undefined;
    const device = await runSharedBoot(platform, { preferredDeviceId, bundleId });
    setPlatformState(platform, { phase: 'idle', deviceId: device.id, deviceName: device.name, message: '', error: '' });
    return { ok: true, platform, device };
  }

  async function stopSimulator({ platform, deviceId } = {}) {
    if (platform !== 'ios' && platform !== 'android') {
      throw makeLaunchError(`不支持停止的平台：${String(platform)}`, { code: 'INVALID_PLATFORM', status: 400 });
    }
    const res = await cleanupSurfaceResources({ surface: platform, deviceId, execFileImpl });
    for (const stopped of res.stopped ?? []) {
      lastLaunchedSignatureByDevice.delete(stopped.id);
      if (sessionsByPlatform.get(platform)?.deviceId === stopped.id) sessionsByPlatform.delete(platform);
      if (platform === 'ios') await iosCompanion?.resetTarget?.(stopped.id)?.catch?.(() => {});
    }
    setPlatformState(platform, { phase: 'idle', message: '', error: '' });
    return res;
  }

  function getBoardStatus(boardId) {
    const active = findSessionByBoardId(boardId);
    const platform = active?.platform ?? boardTargetState.get(boardId) ?? null;
    if (!platform) return { boardId, attached: false, phase: 'idle', message: '', deviceId: '', deviceName: '', error: '' };
    const st = getPlatformState(platform);
    return {
      boardId, attached: Boolean(active), platform, phase: st.phase, message: st.message,
      deviceId: st.deviceId || active?.deviceId || '', deviceName: st.deviceName || active?.deviceName || '',
      bundleId: st.bundleId || '', error: st.error, updatedAt: st.updatedAt,
    };
  }

  return {
    attach, captureFrame, subscribeFrames, sendInput, syncTree, detach,
    startSimulator, stopSimulator, getPlatformState, getAllPlatformStates, getBoardStatus,
    getActiveSessions: () => [...sessionsByPlatform.values()].map(s => ({
      boardId: s.boardId, platform: s.platform, deviceId: s.deviceId, deviceName: s.deviceName, lastActivityAt: s.lastActivityAt,
    })),
    dispose() {
      disposed = true;
      if (hibernateTimer) { clearInterval(hibernateTimer); hibernateTimer = null; }
      sessionsByPlatform.clear(); lastLaunchedSignatureByDevice.clear(); platformStates.clear();
      inflightBootByPlatform.clear(); inflightAttachByPlatform.clear(); boardTargetState.clear();
      iosCompanion?.dispose?.();
    },
  };
}
