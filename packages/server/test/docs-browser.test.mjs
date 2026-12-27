import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { test } from 'node:test';
import {
  CHROME_NOT_FOUND_MESSAGE,
  buildChromeLaunchArgs,
  createDocsBrowserEngine,
  detectChromeExecutable,
  normalizeAllowedHttpUrl,
  resolveDocsBrowserProfileDir,
} from '../src/docs-browser-engine.mjs';
import { handleDocsBrowserRoute, handleDocsBrowserWsUpgrade } from '../src/docs-browser-routes.mjs';
import { checkPublicProjectRoute, capabilitiesFor } from '../src/public-review-guard.mjs';

function createFakeCdpSession() {
  const calls = [];
  const listeners = new Set();
  let closed = false;
  let targetSeq = 0;

  return {
    calls,
    get pid() { return 43210; },
    get closed() { return closed; },
    async call(method, params = {}, sessionId = undefined) {
      calls.push({ method, params, sessionId });
      if (method === 'Target.createTarget') {
        targetSeq += 1;
        return { targetId: `target-${targetSeq}` };
      }
      if (method === 'Target.attachToTarget') {
        return { sessionId: `session-${params.targetId}` };
      }
      if (method === 'Page.getNavigationHistory') {
        return {
          currentIndex: 1,
          entries: [
            { id: 1, url: 'https://example.com/', title: '首页' },
            { id: 2, url: 'https://docs.example.com/prd', title: '需求文档 v1' },
          ],
        };
      }
      if (method === 'Page.captureScreenshot') {
        return { data: 'ZmFrZS1wbmctMng=' };
      }
      return {};
    },
    onEvent(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    emit(event) {
      for (const listener of listeners) listener(event);
    },
    async close() {
      closed = true;
    },
  };
}

test('detectChromeExecutable 优先使用 MIYOO_CHROME_PATH，缺失时返回中文引导不崩溃', async () => {
  const hit = await detectChromeExecutable({
    env: { MIYOO_CHROME_PATH: '/opt/custom/chrome' },
    platform: 'darwin',
    accessFn: async p => {
      if (p !== '/opt/custom/chrome') throw new Error('ENOENT');
    },
  });
  assert.equal(hit.ok, true);
  assert.equal(hit.executable, '/opt/custom/chrome');

  const miss = await detectChromeExecutable({
    env: {},
    platform: 'darwin',
    accessFn: async () => { throw new Error('ENOENT'); },
  });
  assert.equal(miss.ok, false);
  assert.equal(miss.code, 'CHROME_NOT_FOUND');
  assert.equal(miss.message, CHROME_NOT_FOUND_MESSAGE);
});

test('独立 profile 目录隔离在 MIYOO_HOME/docs-browser-profile 且启动参数包含 pipe 与 user-data-dir', () => {
  const home = path.join('/tmp', 'miyoo-test-home');
  const profileDir = resolveDocsBrowserProfileDir(home);
  assert.equal(profileDir, path.join(home, 'docs-browser-profile'));

  const args = buildChromeLaunchArgs({ profileDir });
  assert.ok(args.includes('--headless=new'));
  assert.ok(args.includes('--force-device-scale-factor=2'));
  assert.ok(args.includes('--remote-debugging-pipe'));
  assert.ok(args.includes(`--user-data-dir=${profileDir}`));
  assert.equal(normalizeAllowedHttpUrl('https://feishu.cn/docx/abc'), 'https://feishu.cn/docx/abc');
  assert.equal(normalizeAllowedHttpUrl('file:///etc/passwd'), null);
  assert.equal(normalizeAllowedHttpUrl('javascript:alert(1)'), null);
});

test('docs-browser 引擎支持按需冷启动、DPR 封顶 2、投屏帧 Ack、中文输入与空闲回收', async () => {
  let fakeSession = null;
  let launches = 0;
  const engine = createDocsBrowserEngine({
    miyooHomeDir: path.join('/tmp', 'miyoo-docs-browser-unit'),
    idleTimeoutMs: 40,
    detectChrome: async () => ({ ok: true, executable: '/opt/fake/chrome' }),
    launchSession: async () => {
      launches += 1;
      fakeSession = createFakeCdpSession();
      return fakeSession;
    },
  });

  const received = [];
  await engine.openTab({
    tabId: 'tab-1',
    url: 'https://docs.example.com/prd',
    width: 600,
    height: 800,
    dpr: 3,
    onEvent: evt => received.push(evt),
  });

  assert.equal(launches, 1);
  assert.equal(engine.getTabCount(), 1);
  assert.equal(engine.isRunning(), true);

  const metricsCall = fakeSession.calls.find(c => c.method === 'Emulation.setDeviceMetricsOverride');
  assert.ok(metricsCall);
  assert.equal(metricsCall.params.deviceScaleFactor, 2);
  assert.equal(metricsCall.params.width, 600);
  assert.equal(metricsCall.params.height, 800);

  const screencastCall = fakeSession.calls.find(c => c.method === 'Page.startScreencast');
  assert.ok(screencastCall);
  assert.equal(screencastCall.params.format, 'png');
  assert.equal(screencastCall.params.maxWidth, 1200);
  assert.equal(screencastCall.params.maxHeight, 1600);

  // 模拟 CDP 推帧并验证透传 PNG 格式与自动回发 Page.screencastFrameAck
  fakeSession.emit({
    sessionId: 'session-target-1',
    method: 'Page.screencastFrame',
    params: { data: 'ZmFrZS1wbmc=', sessionId: 99, metadata: { deviceWidth: 600, deviceHeight: 800 } },
  });
  assert.ok(received.some(evt => evt.type === 'frame' && evt.format === 'png' && evt.data === 'ZmFrZS1wbmc='));
  assert.ok(fakeSession.calls.some(c => c.method === 'Page.screencastFrameAck' && c.params.sessionId === 99));

  // 停顿 120ms 后自动补发一帧 2x 无损 PNG 锐化截帧
  await new Promise(resolve => setTimeout(resolve, 160));
  assert.ok(fakeSession.calls.some(c => c.method === 'Page.captureScreenshot' && c.params.format === 'png' && c.params.fromSurface === true));
  assert.ok(received.some(evt => evt.type === 'frame' && evt.format === 'png' && evt.data === 'ZmFrZS1wbmctMng='));

  // 转发滚轮与中文文本输入
  await engine.dispatchMouse('tab-1', { type: 'mouseWheel', x: 120, y: 200, deltaX: 0, deltaY: 84.5 });
  await engine.insertText('tab-1', '中文评审需求文档');
  assert.ok(fakeSession.calls.some(c => c.method === 'Input.dispatchMouseEvent' && c.params.type === 'mouseWheel' && c.params.deltaY === 84.5));
  assert.ok(fakeSession.calls.some(c => c.method === 'Input.insertText' && c.params.text === '中文评审需求文档'));

  // 关闭所有 Tab 后等待空闲回收自动停止 Chrome 进程
  await engine.closeTab('tab-1');
  assert.equal(engine.getTabCount(), 0);
  await new Promise(resolve => setTimeout(resolve, 90));
  assert.equal(engine.isRunning(), false);
  assert.equal(fakeSession.closed, true);

  await engine.dispose();
});

test('公网评审模式物理拒绝所有 /api/docs-browser HTTP 与 WebSocket 路由且不下发 docs:browser 能力', async () => {
  assert.deepEqual(checkPublicProjectRoute('GET', '/api/docs-browser/status'), { allowed: false, status: 403 });
  assert.deepEqual(checkPublicProjectRoute('POST', '/api/docs-browser/open-external'), { allowed: false, status: 403 });
  assert.deepEqual(checkPublicProjectRoute('GET', '/api/docs-browser/ws'), { allowed: false, status: 403 });

  assert.ok(capabilitiesFor({ isPublicReview: false }).includes('docs:browser'));
  assert.ok(!capabilitiesFor({ isPublicReview: true, role: 'viewer' }).includes('docs:browser'));
  assert.ok(!capabilitiesFor({ isPublicReview: true, role: 'commenter' }).includes('docs:browser'));

  let statusCalled = false;
  const res = await handleDocsBrowserRoute(
    { method: 'GET', headers: { host: '127.0.0.1:8080', origin: 'http://127.0.0.1:8080' } },
    '/api/docs-browser/status',
    {
      origin: 'http://127.0.0.1:8080',
      isPublicReview: true,
      engine: {
        status: async () => {
          statusCalled = true;
          return { ok: true };
        },
      },
    },
  );
  assert.equal(res.status, 403);
  assert.equal(res.body.code, 'PUBLIC_ROUTE_FORBIDDEN');
  assert.equal(statusCalled, false);
});

test('同源本机 WebSocket 升级与引擎双向通信正常，公网与跨源升级被 403 拒绝', async () => {
  const fakeSession = createFakeCdpSession();
  const engine = createDocsBrowserEngine({
    miyooHomeDir: path.join('/tmp', 'miyoo-docs-browser-ws-unit'),
    idleTimeoutMs: 0,
    detectChrome: async () => ({ ok: true, executable: '/opt/fake/chrome' }),
    launchSession: async () => fakeSession,
  });

  let isPublicMode = false;
  const VALID_TOKEN = 'valid-page-token-204';
  const server = http.createServer((_req, res) => {
    res.writeHead(404);
    res.end();
  });
  let origin = '';
  server.on('upgrade', (request, socket, head) => {
    handleDocsBrowserWsUpgrade({
      request,
      socket,
      head,
      origin,
      isPublicReview: isPublicMode,
      verifyPageToken: token => token === VALID_TOKEN,
      engine,
    });
  });

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  origin = `http://127.0.0.1:${port}`;

  try {
    // 0. 缺失或非法 pageToken 必须被 403 严格拒绝
    for (const badUrl of [
      `ws://127.0.0.1:${port}/demo/api/docs-browser/ws`,
      `ws://127.0.0.1:${port}/demo/api/docs-browser/ws?pageToken=wrong-token`,
    ]) {
      const rejected = await new Promise(resolve => {
        const badWs = new WebSocket(badUrl, { headers: { Origin: origin } });
        badWs.addEventListener('open', () => {
          badWs.close();
          resolve(false);
        });
        badWs.addEventListener('error', () => resolve(true));
      });
      assert.equal(rejected, true, `无效或缺失 pageToken 必须拒绝升级：${badUrl}`);
    }

    // 1. 本机同源且携带合法 pageToken 连接成功并能完成 open + insertText
    const ws = new WebSocket(`ws://127.0.0.1:${port}/demo/api/docs-browser/ws?pageToken=${VALID_TOKEN}`, {
      headers: { Origin: origin },
    });
    const readyMsg = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('WS 超时')), 3000);
      ws.addEventListener('open', () => {
        ws.send(JSON.stringify({ type: 'open', tabId: 'ws-tab-1', url: 'https://example.com', width: 560, height: 700, dpr: 2 }));
      });
      ws.addEventListener('message', event => {
        const msg = JSON.parse(event.data);
        if (msg.type === 'ready') {
          clearTimeout(timer);
          resolve(msg);
        }
      });
      ws.addEventListener('error', err => {
        clearTimeout(timer);
        reject(err);
      });
    });
    assert.equal(readyMsg.tabId, 'ws-tab-1');
    ws.send(JSON.stringify({ type: 'insertText', text: '测试中文输入' }));
    await new Promise(resolve => setTimeout(resolve, 40));
    assert.ok(fakeSession.calls.some(c => c.method === 'Input.insertText' && c.params.text === '测试中文输入'));
    ws.close();
    await new Promise(resolve => setTimeout(resolve, 40));

    // 2. 公网模式升级必须被拒绝
    isPublicMode = true;
    const blocked = await new Promise(resolve => {
      const badWs = new WebSocket(`ws://127.0.0.1:${port}/demo/api/docs-browser/ws`, {
        headers: { Origin: origin },
      });
      badWs.addEventListener('open', () => {
        badWs.close();
        resolve(false);
      });
      badWs.addEventListener('error', () => resolve(true));
    });
    assert.equal(blocked, true);
  } finally {
    await engine.dispose();
    await new Promise(resolve => server.close(resolve));
  }
});
