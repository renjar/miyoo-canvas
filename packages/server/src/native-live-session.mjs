import { spawn } from 'node:child_process';
import { mkdir, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { disposeQuietly, formatErrorMessage, ignoreExpectedError, isExpectedErrorCode } from '@miyoo/schema/errors';
import { normalizeNativePlatform } from '@miyoo/schema/surface-model';
import { createIdbCompanionPool } from './idb-companion-client.mjs';
import { redactHeadersAndSecrets } from './public-redaction.mjs';
import {
  ANDROID_ACTIVITY_RE,
  ASCII_PRINTABLE_RE,
  BUNDLE_OR_APP_ID_RE,
  DEFAULT_IDLE_HIBERNATE_MS,
  DEVICE_ID_RE,
  FRAME_COALESCE_TTL_MS,
  HARMONY_ABILITY_RE,
  INPUT_TIMEOUT_MS,
  IOS_FRESH_BOOT_LAUNCH_BACKOFF_MS,
  IOS_FRESH_BOOT_LAUNCH_RETRIES,
  IOS_LAUNCH_BACKOFF_MS,
  IOS_LAUNCH_READY_MAX_WAIT_MS,
  IOS_LAUNCH_READY_POLL_MS,
  IOS_LAUNCH_RETRIES,
  IOS_POST_LAUNCH_SETTLE_MS,
  LAUNCH_TIMEOUT_MS,
  SCHEME_RE,
  TREE_TIMEOUT_MS,
  buildDynamicLaunchTarget,
  clamp01,
  computeFrameEtag,
  createIdlePlatformState,
  delay,
  isMostlyBlankLiveFrame,
  makeDeviceError,
  makeNotAttachedError,
  pipeStdin,
  quoteForRemoteShell,
  runCmd,
  sanitizeLaunchArgs,
} from './native-live-helpers.mjs';
import {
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

export { isMostlyBlankLiveFrame };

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
  const activeStreamClosers = new Set();
  const reportCleanup = label => err => {
    if (!isExpectedErrorCode(err, ['ENOENT', 'ESRCH'])) console.error(`[miyoo-native-live] ${label}: ${redactHeadersAndSecrets(formatErrorMessage(err))}`);
  };
  const logQuiet = (label, err) => {
    if (!isExpectedErrorCode(err, ['ENOENT', 'ENOTDIR']) && typeof err?.code !== 'number') console.error(`[miyoo-native-live] ${label}: ${redactHeadersAndSecrets(formatErrorMessage(err))}`);
  };
  let disposed = false;

  const setPlatformState = (platform, patch) => {
    const next = { ...(platformStates.get(platform) ?? createIdlePlatformState(platform)), ...patch, platform, updatedAt: Date.now() };
    platformStates.set(platform, next);
    return next;
  };
  const getPlatformState = platform => ({ ...(platformStates.get(platform) ?? createIdlePlatformState(platform)) });
  const getAllPlatformStates = () => ({ ios: getPlatformState('ios'), android: getPlatformState('android'), harmony: getPlatformState('harmony') });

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
        if (platform === 'ios') void disposeQuietly(() => iosCompanion?.resetTarget?.(session.deviceId), reportCleanup('休眠重置伴生连接失败'));
        void disposeQuietly(() => cleanupSurfaceResources({ surface: platform, deviceId: session.deviceId, execFileImpl }), reportCleanup('休眠清理模拟器失败'));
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
          await disposeQuietly(() => iosCompanion?.resetTarget?.(prep.device.id), reportCleanup('重置新启动模拟器连接失败'));
          lastLaunchedSignatureByDevice.delete(prep.device.id);
        }
        setPlatformState(platform, { deviceId: prep.device.id, deviceName: prep.device.name || prep.device.id, error: '' });
        return {
          id: prep.device.id, name: prep.device.name || prep.device.id, action: prep.action,
          freshlyBooted: prep.action === 'booted_ios_simulator' || prep.action === 'booted_android_emulator',
        };
      } catch (err) {
        const errMsg = redactHeadersAndSecrets(formatErrorMessage(err, '模拟器启动失败'));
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
          let bootedOut = '';
          try { bootedOut = (await runCmd(execFileImpl, 'xcrun', ['simctl', 'list', 'devices', 'booted', '-j'])).stdout; } catch (err) { logQuiet('读取已启动 iOS 模拟器失败', err); }
          const bootedOnly = parseSimctlAvailable(bootedOut).booted;
          if (bootedOnly.length > 0) parsed = { booted: bootedOnly, available: [] };
        }
        const { device: chosen, alreadyBooted } = await selectIosSimulator({ booted: parsed.booted, available: parsed.available, deviceId: safePreferred, bundleId, execFileImpl });
        if (chosen && alreadyBooted) return { id: chosen.id, name: chosen.name || chosen.id };
      } catch (err) { logQuiet('探测在线 iOS 模拟器失败', err); }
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
    } catch (err) { logQuiet('探测鸿蒙设备失败', err); }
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
      } catch (err) { logQuiet('idb_companion 调用失败，回退 CLI', err); }
    }
    return fallback();
  }

  async function navigateOrLaunch(session, board, isTargetChanged, { freshlyBooted = false, forceReload = false, launchParams = null } = {}) {
    if (!isTargetChanged && !freshlyBooted && !forceReload) return;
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
        // 仅在显式 forceReload 或切到不同启动参数画板时终止旧进程；冷启动无需 --terminate-running-process
        const shouldTerminate = !freshlyBooted && (forceReload || (launchArgs.length > 0 && previousSig !== undefined && previousSig !== session.targetSignature));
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
      if (scheme && SCHEME_RE.test(scheme)) {
        await runAdbAmStart(session, `目标页（${scheme}）`, ['-a', 'android.intent.action.VIEW', '-d', quoteForRemoteShell(scheme)]);
        lastLaunchedSignatureByDevice.set(session.deviceId, session.targetSignature);
        return;
      }
      if (bundleOrApp && BUNDLE_OR_APP_ID_RE.test(bundleOrApp) && route && ANDROID_ACTIVITY_RE.test(route) && (route.includes('.') || route.includes('/'))) {
        const extraArgs = ['-n', `${bundleOrApp}/${route}`];
        if (launchParams && typeof launchParams === 'object') {
          for (const [key, val] of Object.entries(launchParams)) {
            extraArgs.push('--es', key, quoteForRemoteShell(String(val)));
          }
        }
        await runAdbAmStart(session, `页面 ${bundleOrApp}/${route}`, extraArgs);
        lastLaunchedSignatureByDevice.set(session.deviceId, session.targetSignature);
      }
      return;
    }
    if (bundleOrApp && BUNDLE_OR_APP_ID_RE.test(bundleOrApp) && route && HARMONY_ABILITY_RE.test(route)) {
      await runCmd(execFileImpl, 'hdc', ['-t', session.deviceId, 'shell', 'aa', 'start', '-b', bundleOrApp, '-a', route], { timeout: LAUNCH_TIMEOUT_MS }).catch(err => {
        const detail = extractCmdErrorText(err);
        throw makeLaunchError(`在鸿蒙设备 ${session.deviceName} 上启动 ${bundleOrApp}/${route} 失败：${detail || 'aa start 执行失败'}`, { detail });
      });
      lastLaunchedSignatureByDevice.set(session.deviceId, session.targetSignature);
    }
  }

  async function doCaptureRaw(session) {
    if (session.platform === 'ios') {
      if (iosCompanion?.isAvailable?.()) {
        try {
          const shot = await iosCompanion.screenshot(session.deviceId, { quality: 0.65, scaleFactor: 0.5 });
          if (shot?.buffer?.length) return { buffer: shot.buffer, mime: shot.mime || 'image/jpeg' };
        } catch (err) { logQuiet('idb_companion 截图失败，回退 simctl', err); }
      }
      const tmp = path.join(os.tmpdir(), `miyoo-live-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`);
      try {
        await runCmd(execFileImpl, 'xcrun', ['simctl', 'io', session.deviceId, 'screenshot', '--type=jpeg', tmp], { encoding: 'buffer' });
        return { buffer: await readFile(tmp), mime: 'image/jpeg' };
      } catch (err) {
        logQuiet('simctl JPEG 截图失败，回退 PNG', err);
        const pngTmp = tmp.replace(/\.jpg$/, '.png');
        try {
          const { stdout } = await runCmd(execFileImpl, 'xcrun', ['simctl', 'io', session.deviceId, 'screenshot', '--type=png', pngTmp], { encoding: 'buffer' });
          const buf = await ignoreExpectedError(() => readFile(pngTmp), ['ENOENT'], stdout);
          return { buffer: Buffer.isBuffer(buf) ? buf : Buffer.from(buf ?? []), mime: 'image/png' };
        } finally {
          await disposeQuietly(() => rm(pngTmp, { force: true }), reportCleanup('清理 iOS 临时 PNG 失败'));
        }
      } finally {
        await disposeQuietly(() => rm(tmp, { force: true }), reportCleanup('清理 iOS 临时 JPEG 失败'));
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
      return { buffer: await readFile(local), mime: 'image/jpeg' };
    } finally {
      await disposeQuietly(() => rm(local, { force: true }), reportCleanup('清理 Harmony 临时帧失败'));
      await disposeQuietly(() => runCmd(execFileImpl, 'hdc', ['-t', session.deviceId, 'shell', 'rm', '-f', remote]), reportCleanup('清理 Harmony 设备临时帧失败'));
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
      } catch (err) { logQuiet('解析画面尺寸失败，沿用上次尺寸', err); }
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

  async function waitForReadyLaunchFrame(session) {
    const maxWaitMs = Number.isFinite(waitReadyTimeoutMs) && waitReadyTimeoutMs > 0 ? waitReadyTimeoutMs : IOS_LAUNCH_READY_MAX_WAIT_MS;
    const pollMs = Number.isFinite(waitReadyPollMs) && waitReadyPollMs >= 0 ? waitReadyPollMs : IOS_LAUNCH_READY_POLL_MS;
    const deadline = Date.now() + maxWaitMs;
    let lastFrame = null;
    while (true) {
      let frame = null;
      try { frame = await captureFrame({ boardId: session.boardId, force: true }); } catch (err) { logQuiet('等待首帧采样失败', err); }
      if (frame) {
        lastFrame = frame;
        let ready = false;
        if (typeof frameReadyCheck === 'function') {
          try { ready = Boolean(await Promise.resolve(frameReadyCheck(frame, session))); } catch (err) { logQuiet('frameReadyCheck 回调异常', err); }
        } else {
          ready = !isMostlyBlankLiveFrame(frame.buffer, frame.mime);
        }
        if (ready) return frame;
      }
      if (Date.now() >= deadline) return lastFrame;
      if (pollMs > 0) await delay(Math.min(pollMs, Math.max(0, deadline - Date.now())));
    }
  }

  function buildTargetSignature(board, boardId, dynamicTarget = null) {
    const bundleOrApp = typeof board?.source?.bundleId === 'string' && board.source.bundleId.trim()
      ? board.source.bundleId.trim() : (typeof board?.source?.appId === 'string' ? board.source.appId.trim() : '');
    const launchArgs = sanitizeLaunchArgs(board?.source?.liveAttach?.launchArgs);
    const scheme = dynamicTarget?.scheme ?? (board?.source?.scheme || '');
    const route = dynamicTarget?.route ?? (board?.source?.route || '');
    const params = dynamicTarget?.params ? Object.entries(dynamicTarget.params).sort(([a], [b]) => a.localeCompare(b)) : [];
    return {
      bundleOrApp,
      targetSignature: JSON.stringify([boardId, bundleOrApp, scheme, route, launchArgs, params]),
    };
  }

  async function attach({ board, viewport, forceReload = false, overrideRoute, overrideScheme, params } = {}) {
    const boardId = typeof board?.id === 'string' ? board.id.trim() : '';
    if (!boardId) throw new TypeError('attach 缺少 board.id');
    const platform = normalizeNativePlatform(board?.source?.platform, 'ios');
    const preferredDeviceId = board?.source?.liveAttach?.deviceId ?? undefined;
    const dynamicTarget = buildDynamicLaunchTarget({
      source: board?.source ?? {},
      overrideRoute,
      overrideScheme,
      params,
    });
    const effectiveBoard = dynamicTarget.hasDynamicOverride
      ? {
          ...board,
          source: {
            ...board?.source,
            ...(dynamicTarget.route ? { route: dynamicTarget.route } : {}),
            ...(dynamicTarget.scheme ? { scheme: dynamicTarget.scheme } : {}),
          },
        }
      : board;
    const { bundleOrApp, targetSignature } = buildTargetSignature(effectiveBoard, boardId, dynamicTarget);
    boardTargetState.set(boardId, platform);
    const existingAttach = inflightAttachByPlatform.get(platform);
    if (!forceReload && existingAttach && existingAttach.targetSignature === targetSignature) return existingAttach.promise;
    const runAttach = async () => {
      const device = await ensureDeviceOnline(platform, preferredDeviceId, { bundleId: bundleOrApp }).catch(err => {
        setPlatformState(platform, { phase: 'error', message: err?.message || '模拟器启动失败', error: err?.message || '模拟器启动失败' });
        throw err;
      });
      // 与 simctl launch 并行预热 idb_companion 连接，首帧就绪时可立即 110ms 抓帧
      if (platform === 'ios' && iosCompanion?.isAvailable?.() && typeof iosCompanion.warmup === 'function') {
        void disposeQuietly(() => iosCompanion.warmup(device.id), reportCleanup('预热 idb_companion 失败'));
      }
      const logicalViewport = {
        w: Number(viewport?.w ?? board?.w) > 0 ? Number(viewport?.w ?? board?.w) : 393,
        h: Number(viewport?.h ?? board?.h) > 0 ? Number(viewport?.h ?? board?.h) : 852,
      };
      const existing = sessionsByPlatform.get(platform);
      const isSameDevice = existing && existing.deviceId === device.id;
      const previousSig = lastLaunchedSignatureByDevice.get(device.id);
      const isWarmTarget = !forceReload && !device.freshlyBooted && (
        (isSameDevice && existing.targetSignature === targetSignature) || previousSig === targetSignature
      );
      const isTargetChanged = Boolean(forceReload || !isWarmTarget);
      const session = isSameDevice ? existing : {
        boardId, platform, deviceId: device.id, deviceName: device.name, targetSignature, logicalViewport,
        presentation: dynamicTarget.presentation,
        pixelSize: { w: logicalViewport.w * 3, h: logicalViewport.h * 3 },
        lastTapPx: { x: Math.round(logicalViewport.w * 1.5), y: Math.round(logicalViewport.h * 1.5) },
        lastFrameBuf: null, lastFrameMime: 'image/jpeg', lastFrameEtag: null, lastCapturedAt: 0,
        dirty: true, inflightCapture: null, viewerCount: 0, lastActivityAt: Date.now(),
      };
      Object.assign(session, {
        boardId, targetSignature, logicalViewport, presentation: dynamicTarget.presentation,
        lastActivityAt: Date.now(), dirty: true,
      });
      sessionsByPlatform.set(platform, session);
      const launchMeta = await navigateOrLaunch(session, effectiveBoard, isTargetChanged, {
        freshlyBooted: Boolean(device.freshlyBooted),
        forceReload: Boolean(forceReload),
        launchParams: dynamicTarget.params,
      }).catch(err => {
        const msg = err?.message || '打开目标应用失败';
        setPlatformState(platform, { phase: 'error', deviceId: session.deviceId, deviceName: session.deviceName, bundleId: bundleOrApp, message: msg, error: msg });
        throw err;
      });
      const shouldWaitReady = Boolean(session.platform === 'ios' && launchMeta?.needsReadyWait && (!execFileImpl || waitReadyTimeoutMs !== undefined || typeof frameReadyCheck === 'function'));
      let frame = null;
      if (shouldWaitReady) {
        frame = await waitForReadyLaunchFrame(session);
      } else {
        try { frame = await captureFrame({ boardId, force: true }); } catch (err) { logQuiet('附着后首帧抓取失败', err); }
      }
      setPlatformState(platform, { phase: 'streaming', deviceId: session.deviceId, deviceName: session.deviceName, bundleId: bundleOrApp, message: '', error: '' });
      return {
        ok: true, phase: 'streaming', boardId, platform, deviceId: session.deviceId, deviceName: session.deviceName,
        ...(dynamicTarget.presentation ? { presentation: dynamicTarget.presentation } : {}),
        ...(dynamicTarget.route ? { route: dynamicTarget.route } : {}),
        ...(dynamicTarget.scheme ? { scheme: dynamicTarget.scheme } : {}),
        warmReconnect: !isTargetChanged && !device.freshlyBooted,
        logicalViewport: session.logicalViewport, pixelSize: session.pixelSize, hasFrame: Boolean(frame), ...(frame ? { frameEtag: frame.etag } : {}),
      };
    };
    const promise = runAttach();
    inflightAttachByPlatform.set(platform, { targetSignature, promise });
    try { return await promise; } finally {
      if (inflightAttachByPlatform.get(platform)?.promise === promise) inflightAttachByPlatform.delete(platform);
    }
  }

  function prewarm({ board, viewport } = {}) {
    if (disposed) return Promise.resolve({ ok: false, accepted: false, reason: 'disposed' });
    const boardId = typeof board?.id === 'string' ? board.id.trim() : '';
    if (!boardId) return Promise.resolve({ ok: false, accepted: false, reason: 'invalid_board' });
    const platform = normalizeNativePlatform(board?.source?.platform, 'ios');
    const st = getPlatformState(platform);
    const { targetSignature } = buildTargetSignature(board, boardId);
    const existing = sessionsByPlatform.get(platform);
    if (
      inflightBootByPlatform.has(platform)
      || inflightAttachByPlatform.has(platform)
      || st.phase === 'booting_simulator'
      || st.phase === 'launching_app'
      || st.phase === 'streaming'
      || (existing && existing.targetSignature === targetSignature)
    ) {
      return Promise.resolve({ ok: true, accepted: true, reused: true, boardId, platform, status: st });
    }
    return attach({ board, viewport });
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
        await disposeQuietly(() => runCmd(execFileImpl, 'adb', ['-s', session.deviceId, 'shell', 'rm', '-f', '/sdcard/miyoo-live-ui.xml']), reportCleanup('清理 Android 临时控件树失败'));
      }
    } else {
      const dpr = session.logicalViewport.w > 0 ? session.pixelSize.w / session.logicalViewport.w : 3;
      try {
        await runCmd(execFileImpl, 'hdc', ['-t', session.deviceId, 'shell', 'uitest', 'dumpLayout', '-p', '/data/local/tmp/miyoo-live-layout.json']);
        const { stdout } = await runCmd(execFileImpl, 'hdc', ['-t', session.deviceId, 'shell', 'cat', '/data/local/tmp/miyoo-live-layout.json']);
        tree = parseHarmonyArkUiLayoutJson(stdout, { viewport: session.logicalViewport, dpr });
      } finally {
        await disposeQuietly(() => runCmd(execFileImpl, 'hdc', ['-t', session.deviceId, 'shell', 'rm', '-f', '/data/local/tmp/miyoo-live-layout.json']), reportCleanup('清理 Harmony 临时布局失败'));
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
    let closed = false, streamHandle = null, pollTimer = null, lastPushedEtag = '';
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
    const closeSub = () => {
      if (closed) return;
      closed = true;
      activeStreamClosers.delete(closeSub);
      session.viewerCount = Math.max(0, (session.viewerCount || 1) - 1);
      if (pollTimer) { clearTimeout(pollTimer); pollTimer = null; }
      disposeQuietly(() => streamHandle?.close?.(), reportCleanup('关闭 MJPEG 流失败'));
      streamHandle = null;
    };
    activeStreamClosers.add(closeSub);
    // 先立即推送首帧，确保静止屏幕也能 <100ms 出画面
    void disposeQuietly(() => captureFrame({ boardId, force: true }).then(f => emitFrame(f.buffer, f.mime)), err => { if (!closed) logQuiet('订阅首帧抓取失败', err); }).finally(async () => {
      if (closed) return;
      if (session.platform === 'ios' && typeof iosCompanion?.openMjpegStream === 'function' && iosCompanion.isAvailable?.()) {
        try {
          streamHandle = await iosCompanion.openMjpegStream(session.deviceId, {
            fps: 24, quality: 0.62, scaleFactor: 0.5, onFrame: buf => emitFrame(buf, 'image/jpeg'),
            onError: () => { if (!closed) { streamHandle = null; startFallbackLoop(); } },
          });
          return;
        } catch (err) { logQuiet('打开 MJPEG 流失败，回退轮询', err); }
      }
      startFallbackLoop();
    });
    return closeSub;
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
      if (platform === 'ios') await disposeQuietly(() => iosCompanion?.resetTarget?.(stopped.id), reportCleanup('停止模拟器后重置伴生连接失败'));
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
      ...(active?.presentation ? { presentation: active.presentation } : {}),
    };
  }

  return {
    attach, prewarm, captureFrame, subscribeFrames, sendInput, syncTree, detach,
    startSimulator, stopSimulator, getPlatformState, getAllPlatformStates, getBoardStatus,
    getActiveSessions: () => [...sessionsByPlatform.values()].map(s => ({
      boardId: s.boardId, platform: s.platform, deviceId: s.deviceId, deviceName: s.deviceName, lastActivityAt: s.lastActivityAt,
    })),
    dispose() {
      if (disposed) return;
      disposed = true;
      if (hibernateTimer) { clearInterval(hibernateTimer); hibernateTimer = null; }
      for (const closeSub of [...activeStreamClosers]) disposeQuietly(closeSub, reportCleanup('关闭订阅失败'));
      activeStreamClosers.clear();
      sessionsByPlatform.clear(); lastLaunchedSignatureByDevice.clear(); platformStates.clear();
      inflightBootByPlatform.clear(); inflightAttachByPlatform.clear(); boardTargetState.clear();
      disposeQuietly(() => iosCompanion?.dispose?.(), reportCleanup('释放 idb_companion 池失败'));
    },
  };
}
