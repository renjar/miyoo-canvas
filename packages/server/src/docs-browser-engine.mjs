import { spawn } from 'node:child_process';
import { access, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { disposeQuietly, formatErrorMessage, ignoreExpectedError, isExpectedErrorCode } from '@miyoo/schema/errors';
import { miyooHome } from './project-location.mjs';
import { redactHeadersAndSecrets } from './public-redaction.mjs';

const DEFAULT_IDLE_TIMEOUT_MS = 120_000;
const DEFAULT_COMMAND_TIMEOUT_MS = 15_000;
const DEFAULT_CRISP_FRAME_DELAY_MS = 120;
const DEFAULT_WIDTH = 960;
const DEFAULT_HEIGHT = 720;
const MAX_DPR = 2;
const STDERR_TAIL_LIMIT = 4096;
const FS_CANDIDATE_CODES = ['ENOENT', 'EACCES', 'ENOTDIR'];

function logUnexpected(label, error) {
  console.error(`[miyoo-docs-browser] ${label}: ${redactHeadersAndSecrets(formatErrorMessage(error))}`);
}

function isExpectedTargetClosedError(error) {
  const msg = formatErrorMessage(error);
  return /Chrome 进程未运行|Chrome 进程已退出|Target closed|Session with given id not found|No target with given id|was destroyed/i.test(msg);
}

function logCdpUnexpected(label, error) {
  if (!isExpectedTargetClosedError(error)) logUnexpected(label, error);
}

export const CHROME_NOT_FOUND_MESSAGE =
  '未找到本机 Chrome / Chromium，请安装 Google Chrome 或通过 MIYOO_CHROME_PATH 指定可执行路径';

export function resolveDocsBrowserProfileDir(miyooHomeDir) {
  return path.join(miyooHome(miyooHomeDir), 'docs-browser-profile');
}

export function getChromeCandidatePaths({ env = process.env, platform = process.platform } = {}) {
  const fromEnv = [env?.MIYOO_CHROME_PATH, env?.MIYOO_CHROME]
    .map(item => (typeof item === 'string' ? item.trim() : ''))
    .filter(Boolean);
  if (platform === 'darwin') {
    return [
      ...fromEnv,
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    ];
  }
  if (platform === 'win32') {
    const programFiles = env?.PROGRAMFILES || 'C:\\Program Files';
    const programFilesX86 = env?.['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)';
    const localAppData = env?.LOCALAPPDATA || '';
    return [
      ...fromEnv,
      path.join(programFiles, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(programFilesX86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      ...(localAppData ? [path.join(localAppData, 'Google', 'Chrome', 'Application', 'chrome.exe')] : []),
    ];
  }
  return [
    ...fromEnv,
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ];
}

export async function detectChromeExecutable({
  env = process.env,
  platform = process.platform,
  accessFn = candidate => access(candidate),
} = {}) {
  const candidates = getChromeCandidatePaths({ env, platform });
  for (const candidate of candidates) {
    try {
      const ok = await ignoreExpectedError(() => accessFn(candidate).then(() => true), FS_CANDIDATE_CODES, false);
      if (ok) return { ok: true, executable: candidate };
    } catch (error) {
      if (!/\bENOENT\b/i.test(formatErrorMessage(error))) {
        logUnexpected(`探测 Chrome 候选路径失败 (${candidate})`, error);
      }
    }
  }
  return {
    ok: false,
    code: 'CHROME_NOT_FOUND',
    message: CHROME_NOT_FOUND_MESSAGE,
  };
}

export function buildChromeLaunchArgs({ profileDir, headless = true } = {}) {
  const args = [
    ...(headless ? ['--headless=new'] : []),
    '--force-device-scale-factor=2',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-networking',
    '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding',
    '--disable-dev-shm-usage',
    '--remote-debugging-pipe',
    `--user-data-dir=${profileDir}`,
    'about:blank',
  ];
  return args;
}

export function normalizeAllowedHttpUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.href;
  } catch {
    return null;
  }
}

function clampViewport({ width, height, dpr }) {
  const safeWidth = Math.max(200, Math.min(2560, Math.round(Number(width) || DEFAULT_WIDTH)));
  const safeHeight = Math.max(200, Math.min(2560, Math.round(Number(height) || DEFAULT_HEIGHT)));
  const safeDpr = Math.max(1, Math.min(MAX_DPR, Number(dpr) || 1));
  return { width: safeWidth, height: safeHeight, dpr: safeDpr };
}

function createStderrTailBuffer(limit = STDERR_TAIL_LIMIT) {
  let text = '';
  return {
    push(chunk) {
      const next = typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8');
      text += next;
      if (text.length > limit) text = text.slice(-limit);
    },
    read() {
      return text.trim();
    },
  };
}

/**
 * 通过 --remote-debugging-pipe 启动本机 Chrome 并提供 CDP 指令调用与事件分发。
 * 严格保留 stderr 尾行缓冲（绝不 stdio: 'ignore' 静默吞错）。
 */
async function launchChromePipeSession({
  executable,
  profileDir,
  spawnImpl = spawn,
  commandTimeoutMs = DEFAULT_COMMAND_TIMEOUT_MS,
  onUnexpectedExit,
}) {
  await mkdir(profileDir, { recursive: true });
  const args = buildChromeLaunchArgs({ profileDir, headless: true });
  const child = spawnImpl(executable, args, {
    stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'],
    windowsHide: true,
  });

  const stderrTail = createStderrTailBuffer();
  child.stderr?.on?.('data', chunk => stderrTail.push(chunk));

  const pending = new Map();
  const eventListeners = new Set();
  let serial = 0;
  let readBuffer = '';
  let closed = false;
  let intentionalClose = false;

  function rejectAllPending(reason) {
    for (const entry of pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(new Error(reason));
    }
    pending.clear();
  }

  const exitPromise = new Promise(resolve => {
    child.once('close', (code, signal) => {
      closed = true;
      const tail = redactHeadersAndSecrets(stderrTail.read());
      const suffix = tail ? `（stderr: ${tail.slice(-300)}）` : '';
      const reason = `Chrome 进程已退出（code=${code ?? 'null'}, signal=${signal ?? 'none'}）${suffix}`;
      rejectAllPending(reason);
      if (!intentionalClose) onUnexpectedExit?.(reason);
      resolve({ code, signal, stderr: tail });
    });
  });

  child.on('error', error => {
    closed = true;
    const tail = redactHeadersAndSecrets(stderrTail.read());
    const baseMsg = redactHeadersAndSecrets(formatErrorMessage(error));
    const detail = tail ? `${baseMsg}（stderr: ${tail.slice(-300)}）` : baseMsg;
    rejectAllPending(`启动本机 Chrome 失败：${detail}`);
    if (!intentionalClose) onUnexpectedExit?.(`启动本机 Chrome 失败：${detail}`);
  });

  const pipeIn = child.stdio?.[3];
  const pipeOut = child.stdio?.[4];
  if (!pipeIn || !pipeOut) {
    disposeQuietly(() => child.kill?.('SIGTERM'), err => { if (!isExpectedErrorCode(err, ['ESRCH'])) logUnexpected('终止异常 Chrome 进程失败', err); });
    throw new Error('无法建立 Chrome CDP 调试管道');
  }

  pipeIn.on('error', () => {
    if (!closed) disposeQuietly(() => child.kill?.('SIGTERM'));
  });
  pipeOut.on('error', () => {
    if (!closed) disposeQuietly(() => child.kill?.('SIGTERM'));
  });
  pipeOut.setEncoding('utf8');
  pipeOut.on('data', chunk => {
    readBuffer += chunk;
    const parts = readBuffer.split('\0');
    readBuffer = parts.pop() ?? '';
    for (const raw of parts) {
      if (!raw) continue;
      let msg;
      try {
        msg = JSON.parse(raw);
      } catch (err) {
        if (!(err instanceof SyntaxError)) logUnexpected('解析 CDP 管道消息失败', err);
        continue;
      }
      if (msg.method) {
        for (const listener of eventListeners) {
          disposeQuietly(() => listener(msg), err => logUnexpected('CDP 事件监听器异常', err));
        }
        continue;
      }
      const req = pending.get(msg.id);
      if (!req) continue;
      pending.delete(msg.id);
      clearTimeout(req.timer);
      if (msg.error) {
        req.reject(new Error(msg.error.message || `CDP 指令失败：${req.method}`));
      } else {
        req.resolve(msg.result ?? {});
      }
    }
  });

  function call(method, params = {}, sessionId = undefined) {
    if (closed) {
      const tail = redactHeadersAndSecrets(stderrTail.read());
      return Promise.reject(new Error(tail ? `Chrome 进程未运行（${tail.slice(-200)}）` : 'Chrome 进程未运行'));
    }
    const id = ++serial;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`CDP 指令超时：${method}`));
      }, commandTimeoutMs);
      pending.set(id, { resolve, reject, timer, method });
      const payload = sessionId ? { id, method, params, sessionId } : { id, method, params };
      try {
        pipeIn.write(JSON.stringify(payload) + '\0');
      } catch (error) {
        clearTimeout(timer);
        pending.delete(id);
        reject(error);
      }
    });
  }

  let closePromise = null;
  async function close() {
    if (closed) return;
    if (closePromise) return closePromise;
    intentionalClose = true;
    closePromise = (async () => {
      let graceTimer = null;
      await Promise.race([
        disposeQuietly(() => call('Browser.close'), err => logCdpUnexpected('发送 Browser.close 失败', err)),
        new Promise(resolve => { graceTimer = setTimeout(resolve, 600); graceTimer.unref?.(); }),
      ]);
      if (graceTimer) clearTimeout(graceTimer);
      if (!closed) {
        disposeQuietly(() => child.kill('SIGTERM'), err => { if (!isExpectedErrorCode(err, ['ESRCH'])) logUnexpected('SIGTERM Chrome 失败', err); });
        const forceTimer = setTimeout(() => {
          if (!closed) disposeQuietly(() => child.kill('SIGKILL'), err => { if (!isExpectedErrorCode(err, ['ESRCH'])) logUnexpected('SIGKILL Chrome 失败', err); });
        }, 2000);
        forceTimer.unref?.();
        try {
          await exitPromise;
        } finally {
          clearTimeout(forceTimer);
        }
      }
    })();
    return closePromise;
  }

  return {
    get pid() { return child.pid ?? null; },
    get closed() { return closed; },
    get stderrTail() { return stderrTail.read(); },
    call,
    onEvent(listener) {
      eventListeners.add(listener);
      return () => eventListeners.delete(listener);
    },
    close,
  };
}

/**
 * 本机 Chrome + CDP 实时投屏引擎：
 * - 按需冷启动、独立持久化 profile（MIYOO_HOME/docs-browser-profile）；
 * - 每个 Tab 对应独立 CDP Page Target，随逻辑宽高 × min(dpr, 2) 维持高清；
 * - 所有 Tab 关闭后按 idleTimeoutMs 自动回收 Chrome 进程；
 * - 进程退出或 dispose() 时清理全部子进程不留孤儿。
 */
export function createDocsBrowserEngine({
  miyooHomeDir,
  idleTimeoutMs = DEFAULT_IDLE_TIMEOUT_MS,
  env = process.env,
  platform = process.platform,
  spawnImpl = spawn,
  detectChrome = () => detectChromeExecutable({ env, platform }),
  launchSession = null,
} = {}) {
  const profileDir = resolveDocsBrowserProfileDir(miyooHomeDir);
  const tabs = new Map();
  let browserSession = null;
  let browserLaunchPromise = null;
  let idleTimer = null;
  let disposed = false;

  function clearIdleTimer() {
    if (idleTimer) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
  }

  function scheduleIdleShutdown() {
    clearIdleTimer();
    if (disposed || tabs.size > 0 || !browserSession) return;
    if (!Number.isFinite(idleTimeoutMs) || idleTimeoutMs <= 0) return;
    idleTimer = setTimeout(() => {
      idleTimer = null;
      if (tabs.size === 0 && browserSession) {
        void stopBrowser();
      }
    }, idleTimeoutMs);
    idleTimer.unref?.();
  }

  function clearTabCrispTimer(tab) {
    if (tab?.crispTimer) {
      clearTimeout(tab.crispTimer);
      tab.crispTimer = null;
    }
  }

  function scheduleCrispFrame(tab, delayMs = DEFAULT_CRISP_FRAME_DELAY_MS) {
    if (!tab || disposed) return;
    clearTabCrispTimer(tab);
    const timer = setTimeout(() => {
      if (tab.crispTimer === timer) tab.crispTimer = null;
      const session = browserSession;
      if (disposed || !session || session.closed || !tabs.has(tab.tabId)) return;
      void disposeQuietly(
        () => session.call('Page.captureScreenshot', {
          format: 'png',
          fromSurface: true,
        }, tab.sessionId).then(result => {
          if (disposed || !tabs.has(tab.tabId)) return;
          const data = result?.data;
          if (typeof data === 'string' && data.length > 0) {
            notifyTab(tab, {
              type: 'frame',
              format: 'png',
              data,
              metadata: {
                deviceWidth: tab.viewport.width,
                deviceHeight: tab.viewport.height,
                deviceScaleFactor: tab.viewport.dpr,
                source: 'captureScreenshot',
              },
            });
          }
        }),
        err => logCdpUnexpected('补帧截图失败', err),
      );
    }, delayMs);
    timer.unref?.();
    tab.crispTimer = timer;
  }

  async function stopBrowser() {
    clearIdleTimer();
    const session = browserSession;
    browserSession = null;
    browserLaunchPromise = null;
    for (const tab of tabs.values()) {
      clearTabCrispTimer(tab);
    }
    tabs.clear();
    if (session) {
      await disposeQuietly(() => session.close(), err => logUnexpected('关闭 Chrome 会话失败', err));
    }
  }

  function notifyTab(tab, event) {
    for (const listener of tab.listeners) {
      disposeQuietly(() => listener(event), err => logUnexpected('Tab 事件监听器异常', err));
    }
  }

  async function pushNavigationState(tab) {
    if (!browserSession || browserSession.closed || !tabs.has(tab.tabId)) return;
    try {
      const history = await browserSession.call('Page.getNavigationHistory', {}, tab.sessionId);
      const entries = Array.isArray(history?.entries) ? history.entries : [];
      const idx = Number.isInteger(history?.currentIndex) ? history.currentIndex : entries.length - 1;
      const current = entries[idx] ?? null;
      const url = current?.url || tab.url || '';
      const title = current?.title || tab.title || '';
      const canGoBack = idx > 0;
      const canGoForward = idx >= 0 && idx < entries.length - 1;
      tab.url = url;
      tab.title = title;
      tab.canGoBack = canGoBack;
      tab.canGoForward = canGoForward;
      notifyTab(tab, { type: 'nav', url, title, canGoBack, canGoForward });
    } catch (error) {
      logCdpUnexpected('同步导航状态失败', error);
    }
  }

  function attachBrowserEventRouting(session) {
    session.onEvent(msg => {
      if (msg.method === 'Target.targetInfoChanged') {
        const info = msg.params?.targetInfo;
        if (!info?.targetId) return;
        for (const tab of tabs.values()) {
          if (tab.targetId !== info.targetId) continue;
          const nextTitle = typeof info.title === 'string' ? info.title : tab.title;
          const nextUrl = typeof info.url === 'string' ? info.url : tab.url;
          if (nextTitle !== tab.title || nextUrl !== tab.url) {
            tab.title = nextTitle;
            tab.url = nextUrl;
            notifyTab(tab, {
              type: 'nav',
              url: tab.url,
              title: tab.title,
              canGoBack: tab.canGoBack,
              canGoForward: tab.canGoForward,
            });
          }
        }
        return;
      }

      if (!msg.sessionId) return;
      let matchedTab = null;
      for (const tab of tabs.values()) {
        if (tab.sessionId === msg.sessionId) {
          matchedTab = tab;
          break;
        }
      }
      if (!matchedTab) return;

      if (msg.method === 'Page.screencastFrame') {
        const { data, metadata, sessionId: frameSessionId } = msg.params ?? {};
        if (frameSessionId !== undefined) {
          void disposeQuietly(
            () => session.call('Page.screencastFrameAck', { sessionId: frameSessionId }, matchedTab.sessionId),
            err => logCdpUnexpected('发送 screencastFrameAck 失败', err),
          );
        }
        if (typeof data === 'string' && data.length > 0) {
          notifyTab(matchedTab, {
            type: 'frame',
            format: 'png',
            data,
            metadata: metadata ?? null,
          });
        }
        return;
      }

      if (msg.method === 'Page.frameNavigated' && !msg.params?.frame?.parentId) {
        void pushNavigationState(matchedTab);
        scheduleCrispFrame(matchedTab);
        return;
      }
      if (msg.method === 'Page.navigatedWithinDocument' || msg.method === 'Page.loadEventFired') {
        void pushNavigationState(matchedTab);
        scheduleCrispFrame(matchedTab);
      }
    });
  }

  async function ensureBrowser() {
    if (disposed) throw new Error('内置浏览器引擎已关闭');
    clearIdleTimer();
    if (browserSession && !browserSession.closed) return browserSession;
    if (browserLaunchPromise) return browserLaunchPromise;

    browserLaunchPromise = (async () => {
      const detected = await detectChrome();
      if (!detected?.ok || !detected.executable) {
        const error = new Error(detected?.message || CHROME_NOT_FOUND_MESSAGE);
        error.code = detected?.code || 'CHROME_NOT_FOUND';
        throw error;
      }
      const onUnexpectedExit = reason => {
        if (browserSession) browserSession = null;
        for (const tab of tabs.values()) {
          notifyTab(tab, { type: 'error', code: 'CHROME_EXITED', message: reason });
        }
        tabs.clear();
      };
      const session = launchSession
        ? await launchSession({ executable: detected.executable, profileDir, onUnexpectedExit })
        : await launchChromePipeSession({ executable: detected.executable, profileDir, spawnImpl, onUnexpectedExit });
      attachBrowserEventRouting(session);
      browserSession = session;
      return session;
    })().finally(() => {
      browserLaunchPromise = null;
    });

    return browserLaunchPromise;
  }

  async function applyViewportAndScreencast(session, tab) {
    const { width, height, dpr } = tab.viewport;
    await session.call('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: dpr,
      mobile: false,
    }, tab.sessionId);
    await session.call('Page.startScreencast', {
      format: 'png',
      maxWidth: Math.round(width * dpr),
      maxHeight: Math.round(height * dpr),
      everyNthFrame: 1,
    }, tab.sessionId);
    scheduleCrispFrame(tab);
  }

  async function openTab({ tabId, url = '', width = DEFAULT_WIDTH, height = DEFAULT_HEIGHT, dpr = 1, onEvent = null }) {
    if (!tabId || typeof tabId !== 'string') throw new Error('缺少 tabId');
    clearIdleTimer();
    const session = await ensureBrowser();
    const existing = tabs.get(tabId);
    if (existing) {
      if (typeof onEvent === 'function') existing.listeners.add(onEvent);
      if (width && height) {
        await resizeTab(tabId, { width, height, dpr });
      }
      if (url) {
        await navigateTab(tabId, url);
      } else {
        void pushNavigationState(existing);
      }
      return { tabId, url: existing.url, title: existing.title };
    }

    const viewport = clampViewport({ width, height, dpr });
    const { targetId } = await session.call('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await session.call('Target.attachToTarget', { targetId, flatten: true });
    const tab = {
      tabId,
      targetId,
      sessionId,
      viewport,
      url: '',
      title: '',
      canGoBack: false,
      canGoForward: false,
      crispTimer: null,
      listeners: new Set(typeof onEvent === 'function' ? [onEvent] : []),
    };
    tabs.set(tabId, tab);

    await session.call('Page.enable', {}, sessionId);
    await disposeQuietly(() => session.call('Target.setDiscoverTargets', { discover: true }), err => logCdpUnexpected('开启目标发现失败', err));
    await applyViewportAndScreencast(session, tab);

    const safeUrl = normalizeAllowedHttpUrl(url);
    if (safeUrl) {
      await session.call('Page.navigate', { url: safeUrl }, sessionId);
      tab.url = safeUrl;
    }
    void pushNavigationState(tab);
    return { tabId, targetId, sessionId, url: tab.url, title: tab.title };
  }

  function getTabOrThrow(tabId) {
    const tab = tabs.get(tabId);
    if (!tab || !browserSession || browserSession.closed) {
      throw new Error('浏览器标签会话不存在或已关闭');
    }
    return { tab, session: browserSession };
  }

  async function navigateTab(tabId, rawUrl) {
    const safeUrl = normalizeAllowedHttpUrl(rawUrl);
    if (!safeUrl) throw new Error('仅支持访问 http:// 或 https:// 网页地址');
    const { tab, session } = getTabOrThrow(tabId);
    await session.call('Page.navigate', { url: safeUrl }, tab.sessionId);
    tab.url = safeUrl;
    void pushNavigationState(tab);
    scheduleCrispFrame(tab);
    return { ok: true, url: safeUrl };
  }

  async function goBack(tabId) {
    const { tab, session } = getTabOrThrow(tabId);
    const history = await session.call('Page.getNavigationHistory', {}, tab.sessionId);
    const entries = Array.isArray(history?.entries) ? history.entries : [];
    const idx = Number.isInteger(history?.currentIndex) ? history.currentIndex : 0;
    if (idx > 0 && entries[idx - 1]) {
      await session.call('Page.navigateToHistoryEntry', { entryId: entries[idx - 1].id }, tab.sessionId);
    }
    void pushNavigationState(tab);
    scheduleCrispFrame(tab);
  }

  async function goForward(tabId) {
    const { tab, session } = getTabOrThrow(tabId);
    const history = await session.call('Page.getNavigationHistory', {}, tab.sessionId);
    const entries = Array.isArray(history?.entries) ? history.entries : [];
    const idx = Number.isInteger(history?.currentIndex) ? history.currentIndex : 0;
    if (idx < entries.length - 1 && entries[idx + 1]) {
      await session.call('Page.navigateToHistoryEntry', { entryId: entries[idx + 1].id }, tab.sessionId);
    }
    void pushNavigationState(tab);
    scheduleCrispFrame(tab);
  }

  async function reloadTab(tabId) {
    const { tab, session } = getTabOrThrow(tabId);
    await session.call('Page.reload', {}, tab.sessionId);
    scheduleCrispFrame(tab);
  }

  async function resizeTab(tabId, { width, height, dpr }) {
    const { tab, session } = getTabOrThrow(tabId);
    const next = clampViewport({ width, height, dpr });
    if (
      tab.viewport.width === next.width
      && tab.viewport.height === next.height
      && tab.viewport.dpr === next.dpr
    ) return;
    tab.viewport = next;
    await applyViewportAndScreencast(session, tab);
  }

  async function dispatchMouse(tabId, payload = {}) {
    const { tab, session } = getTabOrThrow(tabId);
    const type = payload.type;
    if (!['mousePressed', 'mouseReleased', 'mouseMoved', 'mouseWheel'].includes(type)) return;
    const params = {
      type,
      x: Math.max(0, Math.round(Number(payload.x) || 0)),
      y: Math.max(0, Math.round(Number(payload.y) || 0)),
      modifiers: Number(payload.modifiers) || 0,
    };
    if (type === 'mouseWheel') {
      params.deltaX = Number(payload.deltaX) || 0;
      params.deltaY = Number(payload.deltaY) || 0;
    } else if (type === 'mousePressed' || type === 'mouseReleased') {
      params.button = ['left', 'middle', 'right', 'back', 'forward'].includes(payload.button)
        ? payload.button
        : 'left';
      params.clickCount = Math.max(1, Math.min(3, Math.round(Number(payload.clickCount) || 1)));
    }
    await session.call('Input.dispatchMouseEvent', params, tab.sessionId);
    if (type !== 'mouseMoved') scheduleCrispFrame(tab);
  }

  async function dispatchKey(tabId, payload = {}) {
    const { tab, session } = getTabOrThrow(tabId);
    const type = ['rawKeyDown', 'keyDown', 'keyUp', 'char'].includes(payload.type) ? payload.type : 'rawKeyDown';
    const params = {
      type,
      modifiers: Number(payload.modifiers) || 0,
      ...(typeof payload.key === 'string' ? { key: payload.key } : {}),
      ...(typeof payload.code === 'string' ? { code: payload.code } : {}),
      ...(Number.isFinite(Number(payload.windowsVirtualKeyCode))
        ? { windowsVirtualKeyCode: Number(payload.windowsVirtualKeyCode), nativeVirtualKeyCode: Number(payload.windowsVirtualKeyCode) }
        : {}),
      ...(typeof payload.text === 'string' ? { text: payload.text } : {}),
      ...(typeof payload.unmodifiedText === 'string' ? { unmodifiedText: payload.unmodifiedText } : {}),
      ...(Array.isArray(payload.commands) && payload.commands.length > 0 ? { commands: payload.commands } : {}),
    };
    await session.call('Input.dispatchKeyEvent', params, tab.sessionId);
    scheduleCrispFrame(tab);
  }

  async function insertText(tabId, text) {
    if (typeof text !== 'string' || !text) return;
    const { tab, session } = getTabOrThrow(tabId);
    await session.call('Input.insertText', { text }, tab.sessionId);
    scheduleCrispFrame(tab);
  }

  async function closeTab(tabId, listenerToRemove = null) {
    const tab = tabs.get(tabId);
    if (!tab) return;
    if (listenerToRemove) {
      tab.listeners.delete(listenerToRemove);
      if (tab.listeners.size > 0) return;
    }
    clearTabCrispTimer(tab);
    tabs.delete(tabId);
    const session = browserSession;
    if (session && !session.closed) {
      await disposeQuietly(() => session.call('Page.stopScreencast', {}, tab.sessionId), err => logCdpUnexpected('停止投屏失败', err));
      await disposeQuietly(() => session.call('Target.closeTarget', { targetId: tab.targetId }), err => logCdpUnexpected('关闭目标页失败', err));
    }
    if (tabs.size === 0) {
      scheduleIdleShutdown();
    }
  }

  async function status() {
    const detected = await detectChrome();
    return {
      ok: true,
      available: Boolean(detected?.ok),
      executable: detected?.ok ? detected.executable : null,
      running: Boolean(browserSession && !browserSession.closed),
      pid: browserSession && !browserSession.closed ? browserSession.pid : null,
      tabCount: tabs.size,
      profileDir,
      ...(detected?.ok ? {} : { code: detected?.code || 'CHROME_NOT_FOUND', message: detected?.message || CHROME_NOT_FOUND_MESSAGE }),
    };
  }

  let disposePromise = null;
  async function dispose() {
    disposed = true;
    disposePromise ??= stopBrowser();
    await disposePromise;
  }

  return {
    profileDir,
    status,
    openTab,
    navigateTab,
    goBack,
    goForward,
    reloadTab,
    resizeTab,
    dispatchMouse,
    dispatchKey,
    insertText,
    closeTab,
    dispose,
    getTabCount: () => tabs.size,
    isRunning: () => Boolean(browserSession && !browserSession.closed),
  };
}
