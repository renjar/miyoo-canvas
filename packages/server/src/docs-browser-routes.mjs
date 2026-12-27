import { spawn } from 'node:child_process';
import { normalizeAllowedHttpUrl } from './docs-browser-engine.mjs';
import { rejectUpgradeSocket } from './public-auth.mjs';
import { verifySameOriginAndPageToken } from './security-gateway.mjs';
import { readJsonBodyLimited } from './v14-routes.mjs';
import { acceptWebSocketUpgrade } from './ws-server-codec.mjs';

const PUBLIC_FORBIDDEN_BODY = Object.freeze({
  ok: false,
  code: 'PUBLIC_ROUTE_FORBIDDEN',
  message: '公网评审模式禁止访问内置浏览器接口',
});

async function openUrlInSystemBrowser(targetUrl, { platform = process.platform, launch = spawn } = {}) {
  const safeUrl = normalizeAllowedHttpUrl(targetUrl);
  if (!safeUrl) return { status: 400, body: { ok: false, message: '仅支持在系统浏览器打开 http:// 或 https:// 链接' } };
  const commands = {
    darwin: ['open', [safeUrl]],
    linux: ['xdg-open', [safeUrl]],
    win32: ['cmd.exe', ['/d', '/c', 'start', '""', safeUrl]],
  };
  if (!Object.hasOwn(commands, platform)) {
    return { status: 501, body: { ok: false, message: '当前平台不支持打开系统浏览器' } };
  }
  const [command, args] = commands[platform];
  try {
    await new Promise((resolve, reject) => {
      let stderrTail = '';
      const child = launch(command, args, {
        shell: false,
        stdio: ['ignore', 'ignore', 'pipe'],
        windowsHide: true,
        windowsVerbatimArguments: platform === 'win32',
      });
      child.stderr?.on?.('data', chunk => {
        stderrTail = (stderrTail + Buffer.from(chunk).toString('utf8')).slice(-512);
      });
      child.once('error', reject);
      child.once('close', (code, signal) => {
        if (code === 0) resolve();
        else reject(new Error((signal ?? `退出码 ${code}`) + (stderrTail.trim() ? `：${stderrTail.trim()}` : '')));
      });
    });
    return { status: 200, body: { ok: true } };
  } catch (error) {
    return { status: 502, body: { ok: false, message: `无法打开系统浏览器：${error.code ?? error.message}` } };
  }
}

/**
 * 处理 /{slug}/api/docs-browser/* HTTP 路由。
 * 公网评审模式一律物理拒绝 403，绝不触发本机 Chrome 探测或启动。
 */
export async function handleDocsBrowserRoute(request, subpath, {
  origin,
  isPublicReview = false,
  verifyPageToken = null,
  engine = null,
  openExternalUrl = openUrlInSystemBrowser,
} = {}) {
  if (isPublicReview) {
    return { status: 403, body: PUBLIC_FORBIDDEN_BODY };
  }

  const originErr = verifySameOriginAndPageToken(request, origin, {
    verifyPageToken,
    requirePageToken: false,
    allowFetchSiteNone: true,
    crossSiteMessage: '禁止跨站访问内置浏览器接口',
  });
  if (originErr) {
    return { status: originErr.status, body: originErr.body };
  }

  if (subpath === '/api/docs-browser/status') {
    if (request.method !== 'GET') {
      return { status: 405, body: { ok: false, message: '请求方法不受支持' }, headers: { Allow: 'GET' } };
    }
    if (!engine) {
      return { status: 503, body: { ok: false, message: '内置浏览器引擎未启用' } };
    }
    return { status: 200, body: await engine.status() };
  }

  if (subpath === '/api/docs-browser/open-external') {
    if (request.method !== 'POST') {
      return { status: 405, body: { ok: false, message: '请求方法不受支持' }, headers: { Allow: 'POST' } };
    }
    const body = await readJsonBodyLimited(request, 4096);
    if (!body || typeof body.url !== 'string') {
      return { status: 400, body: { ok: false, message: '缺少有效的网页链接 url' } };
    }
    return await openExternalUrl(body.url);
  }

  if (subpath === '/api/docs-browser/close-tab') {
    if (request.method !== 'POST') {
      return { status: 405, body: { ok: false, message: '请求方法不受支持' }, headers: { Allow: 'POST' } };
    }
    const body = await readJsonBodyLimited(request, 2048);
    if (!body || typeof body.tabId !== 'string' || !body.tabId.trim()) {
      return { status: 400, body: { ok: false, message: '缺少 tabId' } };
    }
    await engine?.closeTab?.(body.tabId.trim());
    return { status: 200, body: { ok: true } };
  }

  return { status: 404, body: { ok: false, message: '内置浏览器接口路径不存在' } };
}

/**
 * 处理本机同源 /api/docs-browser/ws（或 /{slug}/api/docs-browser/ws）WebSocket 升级与 CDP 双向桥接。
 * 公网评审模式物理拒绝 403，严格校验 Origin 同源与页面令牌。
 */
export function handleDocsBrowserWsUpgrade({
  request,
  socket,
  head,
  origin,
  isPublicReview = false,
  verifyPageToken = null,
  engine = null,
  upgrades = null,
} = {}) {
  if (isPublicReview) {
    return rejectUpgradeSocket(socket, 403, 'Forbidden');
  }
  if (!engine) {
    return rejectUpgradeSocket(socket, 503, 'Service Unavailable');
  }
  const reqOrigin = request.headers.origin;
  if (!reqOrigin || reqOrigin !== origin) {
    return rejectUpgradeSocket(socket, 403, 'Forbidden');
  }
  if (typeof verifyPageToken === 'function') {
    const parsedUrl = new URL(request.url, origin);
    const queryToken = parsedUrl.searchParams.get('pageToken') || '';
    if (!queryToken || !verifyPageToken(queryToken)) {
      return rejectUpgradeSocket(socket, 403, 'Forbidden');
    }
  }

  const ws = acceptWebSocketUpgrade(request, socket, head);
  if (!ws) return;

  upgrades?.add?.(socket);
  socket.once('close', () => upgrades?.delete?.(socket));

  let boundTabId = null;
  const onEngineEvent = event => {
    if (ws.isOpen()) ws.send(event);
  };

  ws.onMessage(async raw => {
    let msg;
    try {
      msg = JSON.parse(typeof raw === 'string' ? raw : raw.toString('utf8'));
    } catch {
      return;
    }
    if (!msg || typeof msg !== 'object') return;
    const type = msg.type;
    try {
      if (type === 'open') {
        const nextTabId = typeof msg.tabId === 'string' ? msg.tabId.trim() : '';
        if (!nextTabId) return;
        if (boundTabId && boundTabId !== nextTabId) {
          await engine.closeTab(boundTabId, onEngineEvent);
        }
        boundTabId = nextTabId;
        const opened = await engine.openTab({
          tabId: nextTabId,
          url: typeof msg.url === 'string' ? msg.url : '',
          width: msg.width,
          height: msg.height,
          dpr: msg.dpr,
          onEvent: onEngineEvent,
        });
        ws.send({ type: 'ready', tabId: nextTabId, url: opened.url, title: opened.title });
        return;
      }
      if (!boundTabId) return;
      if (type === 'navigate') {
        await engine.navigateTab(boundTabId, msg.url);
      } else if (type === 'back') {
        await engine.goBack(boundTabId);
      } else if (type === 'forward') {
        await engine.goForward(boundTabId);
      } else if (type === 'reload') {
        await engine.reloadTab(boundTabId);
      } else if (type === 'resize') {
        await engine.resizeTab(boundTabId, { width: msg.width, height: msg.height, dpr: msg.dpr });
      } else if (type === 'mouse') {
        await engine.dispatchMouse(boundTabId, msg.event ?? msg);
      } else if (type === 'key') {
        await engine.dispatchKey(boundTabId, msg.event ?? msg);
      } else if (type === 'insertText') {
        await engine.insertText(boundTabId, msg.text);
      } else if (type === 'close') {
        const closingId = boundTabId;
        boundTabId = null;
        await engine.closeTab(closingId, onEngineEvent);
      }
    } catch (error) {
      if (ws.isOpen()) {
        ws.send({
          type: 'error',
          code: error?.code || 'DOCS_BROWSER_ERROR',
          message: error?.message || '内置浏览器操作失败',
        });
      }
    }
  });

  ws.onClose(() => {
    if (boundTabId) {
      const closingId = boundTabId;
      boundTabId = null;
      void engine.closeTab(closingId, onEngineEvent).catch(() => {});
    }
  });
}
