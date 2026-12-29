import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import { startFrameLoader } from '../src/frame-loader.mjs';
import { CANVAS_HOSTNAME } from '../src/control.mjs';
import { appOrigin, bridge, linkBridge, source, stackBridge, style } from './helpers/bridge-harness.mjs';

test('[鉴权] 页面桥只在帧鉴权后允许合法变量，保留引用、解析值和原内联优先级', async () => {
  const { apply, bind, inline } = bridge();
  assert.equal(await apply({ color: 'var(--brand-primary)' }), undefined);
  await bind();
  assert.equal(await apply({ color: 'var(--brand-primary)' }, { token: 'wrong' }), undefined);
  const reply = await apply({ color: 'var(--brand-primary)' });
  assert.equal(reply.ok, true, reply.error);
  const [{ before, after, token }] = reply.result.changes;
  assert.deepEqual([before, after, token.reference, token.value], ['red', 'blue', 'var(--brand-primary)', 'blue']);
  assert.equal(inline.getPropertyValue('color'), 'var(--brand-primary)');
  assert.equal(reply.result.element.tokens.filter(token => token.name === '--brand-primary').length, 1);
  assert.ok(reply.result.element.tokens.some(token => token.name === '--space-local'));
  assert.ok(reply.result.element.tokens.every(token => !['--empty', '--unresolved'].includes(token.name)));
  assert.equal((await apply({ color: null })).ok, true);
  assert.equal(inline.getPropertyValue('color'), 'red');
  assert.equal(inline.getPropertyPriority('color'), 'important');
});

test('危险或无效样式值使整个桥接补丁被拒绝', async () => {
  const { apply, bind, inline } = bridge();
  await bind();
  for (const [prop, value] of [
    ['fill', 'var(--unsafe)'], ['color', 'var(--missing)'], ['color', 'var(--brand-primary,red)'],
    ['fill', 'url(/paint)'], ['fill', 'image(red)'], ['fill', 'attr(data-color)'], ['fill', 'expression(foo)'],
    ['fill', 'javascript:foo'], ['fill', 'blue;display:none'], ['fill', 'blue/* */'],
    ['fill', 'red\u0000'], ['fill', 'u\\72l(/foo)'], ['color', '12px'],
  ]) {
    assert.equal((await apply({ left: '2px', [prop]: value })).ok, false, value);
    assert.equal(inline.getPropertyValue('left'), '');
  }
});


test('[鉴权] 加载引导只中继仍挂载且逐层同源的后代放行凭据，不转交身份 UUID', () => {
  const requests = [], listeners = [];
  const parent = { postMessage: (data, target) => requests.push({ ...data, target }) };
  const window = { origin: appOrigin, parent };
  const canvas = 'https://canvas.example';
  const document = {
    documentElement: { setAttribute() {} },
    currentScript: { dataset: { miyooCanvasOrigin: canvas, miyooFrame: crypto.randomUUID() } },
    addEventListener() {}, querySelectorAll: () => [],
  };
  window.document = document;
  runInNewContext('(' + startFrameLoader.toString() + ')()', {
    document, window, top: parent, parent, location: { ancestorOrigins: [canvas] },
    MutationObserver: class { observe() {} },
    addEventListener(type, fn) { if (type === 'message') listeners.push(fn); },
  });
  assert.equal(requests.length, 1);
  assert.equal(requests[0].type, 'board-request');
  const embed = (owner, origin = appOrigin) => {
    const view = { parent: owner, origin, document: {} };
    view.frameElement = { contentWindow: view, ownerDocument: owner.document, contentDocument: view.document, isConnected: true };
    return view;
  };
  const child = embed(window);
  const grandchild = embed(child);
  const release = { channel: 'miyoo-bridge/1', type: 'nested-release', nonce: 'a'.repeat(36) };
  const send = (data, source = child, origin = appOrigin) => listeners.forEach(fn => fn({ data, source, origin }));
  send(release, child, 'https://outside.example');
  send(release, { parent: {} });
  send({ ...release, nonce: crypto.randomUUID() });
  send(release, embed(embed(window, 'https://outside.example')));
  send(release, embed(embed(window, 'null')));
  const detached = embed(window);
  detached.frameElement.isConnected = false;
  send(release, embed(detached));
  const stale = embed(child);
  stale.frameElement.contentDocument = {};
  send(release, stale);
  send(release, { parent, origin: appOrigin });
  send(release, window);

  assert.equal(requests.length, 1);
  send(release);
  assert.equal(requests.length, 2);
  assert.deepEqual(requests[1], { ...release, target: canvas });
  send(release, grandchild);
  assert.deepEqual(requests[2], { ...release, target: canvas });
});

test('[业务] syncLinkAnchors 按 selector > text > point 优先级解析并遵守状态与隐私边界', async () => {
  const btn = {
    tagName: 'BUTTON', localName: 'button', id: 'pay', selectors: ['#pay'],
    textContent: '去结算', attrs: { 'aria-label': '去结算' },
    getBoundingClientRect: () => ({ left: 40, top: 700, right: 350, bottom: 748, width: 310, height: 48 }),
  };
  const byText = {
    tagName: 'BUTTON', localName: 'button', selectors: [],
    textContent: '提交订单',
    getBoundingClientRect: () => ({ left: 20, top: 200, right: 160, bottom: 244, width: 140, height: 44 }),
  };
  const byPoint = {
    tagName: 'BUTTON', localName: 'button', selectors: [],
    textContent: '点选按钮',
    getBoundingClientRect: () => ({ left: 100, top: 300, right: 200, bottom: 350, width: 100, height: 50 }),
  };
  const hiddenBtn = {
    tagName: 'BUTTON', localName: 'button', selectors: ['#hidden'],
    textContent: '隐藏按钮', attrs: { hidden: '' },
    getBoundingClientRect: () => ({ left: 20, top: 100, right: 120, bottom: 140, width: 100, height: 40 }),
  };
  let offY = 900;
  const scrollBtn = {
    tagName: 'BUTTON', localName: 'button', selectors: ['#scroll'],
    textContent: '滚动按钮',
    getBoundingClientRect: () => ({ left: 50, top: offY, right: 190, bottom: offY + 44, width: 140, height: 44 }),
  };
  const b = linkBridge({ route: '/cart?step=1', elements: [btn, byText, byPoint, hiddenBtn, scrollBtn] });
  await b.send({ type: 'init' });
  await b.send({
    id: 'req-1', type: 'request', cmd: 'syncLinkAnchors', payload: {
      anchors: [
        { id: 'l-sel', anchor: { selector: '#pay', text: '提交订单', route: '/cart?step=1' } },
        { id: 'l-broken', anchor: { selector: '#missing', text: '提交订单', point: { x: 0.4, y: 0.38 } } },
        { id: 'l-text', anchor: { text: '提交订单', route: '/cart' } },
        { id: 'l-point', anchor: { point: { x: 0.38, y: 0.38 } } },
        { id: 'l-hidden', anchor: { selector: '#hidden' } },
        { id: 'l-offscreen', anchor: { selector: '#scroll' } },
        { id: 'l-route-miss', anchor: { selector: '#pay', route: '/other' } },
      ],
    },
  });
  b.flushRaf();
  assert.equal(b.rafQueue.length, 0, '不留下空转 rAF');
  const msg = b.plain(b.signals.filter(item => item.type === 'link-anchors').at(-1));
  assert.ok(msg);
  assert.deepEqual(msg.anchors['l-sel'], { status: 'resolved', rect: { x: 40, y: 700, w: 310, h: 48 }, viewport: { w: 390, h: 844 } });
  assert.deepEqual(msg.anchors['l-broken'], { status: 'not-found', rect: null, viewport: { w: 390, h: 844 } });
  assert.deepEqual(msg.anchors['l-text'], { status: 'resolved', rect: { x: 20, y: 200, w: 140, h: 44 }, viewport: { w: 390, h: 844 } });
  assert.deepEqual(msg.anchors['l-point'], { status: 'resolved', rect: { x: 100, y: 300, w: 100, h: 50 }, viewport: { w: 390, h: 844 } });
  assert.deepEqual(msg.anchors['l-hidden'], { status: 'hidden', rect: null, viewport: { w: 390, h: 844 } });
  assert.deepEqual(msg.anchors['l-offscreen'], { status: 'offscreen', rect: null, viewport: { w: 390, h: 844 } });
  assert.deepEqual(msg.anchors['l-route-miss'], { status: 'not-found', rect: null, viewport: { w: 390, h: 844 } });
  for (const entry of Object.values(msg.anchors)) {
    assert.deepEqual(Object.keys(entry).sort(), ['rect', 'status', 'viewport']);
  }

  // 多次滚动合帧，且内容未变时不重复发送。
  const beforeCount = b.signals.filter(item => item.type === 'link-anchors').length;
  b.listeners.get('scroll')();
  b.listeners.get('scroll')();
  b.flushRaf();
  assert.equal(b.signals.filter(item => item.type === 'link-anchors').length, beforeCount);

  offY = 500;
  b.listeners.get('scroll')();
  b.flushRaf();
  assert.equal(b.signals.filter(item => item.type === 'link-anchors').length, beforeCount + 1);
  assert.deepEqual(b.plain(b.signals.filter(item => item.type === 'link-anchors').at(-1).anchors['l-offscreen']), {
    status: 'resolved', rect: { x: 50, y: 500, w: 140, h: 44 }, viewport: { w: 390, h: 844 },
  });
});

test('[鉴权] syncLinkAnchors 支持同源嵌套子帧并在跨源子帧安全回退', async () => {
  const frameWindow = { postMessage() {} };
  const nestedDoc = {
    URL: 'https://canvas.example/child',
    head: {},
    documentElement: { hasAttribute: () => true },
    querySelector: () => null,
  };
  const sameOriginFrame = {
    tagName: 'IFRAME', localName: 'iframe', selectors: ['#sub'],
    offsetWidth: 300, offsetHeight: 400, clientLeft: 2, clientTop: 2,
    contentWindow: Object.assign(frameWindow, { origin: 'https://canvas.example' }),
    contentDocument: nestedDoc,
    getBoundingClientRect: () => ({ left: 40, top: 100, right: 340, bottom: 500, width: 300, height: 400 }),
  };
  const crossOriginFrame = {
    tagName: 'IFRAME', localName: 'iframe', selectors: ['#cross'],
    offsetWidth: 300, offsetHeight: 200, clientLeft: 0, clientTop: 0,
    contentWindow: { get origin() { throw new Error('跨域'); } },
    get contentDocument() { throw new Error('跨域'); },
    getBoundingClientRect: () => ({ left: 40, top: 520, right: 340, bottom: 720, width: 300, height: 200 }),
  };
  const b = linkBridge({ elements: [sameOriginFrame, crossOriginFrame], nested: { frame: sameOriginFrame } });
  await b.send({ type: 'init' });
  // 模拟同源子帧完成握手并回报内部锚点。
  await b.send({ type: 'hello', sandboxed: false }, frameWindow, 'https://canvas.example');
  const initMsg = [];
  frameWindow.postMessage = msg => initMsg.push(msg);
  await b.send({ type: 'hello', sandboxed: false }, frameWindow, 'https://canvas.example');
  await b.send({
    id: 'req-nested', type: 'request', cmd: 'syncLinkAnchors', payload: {
      anchors: [
        { id: 'l-in', anchor: { selector: 'miyoo-frame:["#sub","#inner"]' } },
        { id: 'l-cross', anchor: { selector: 'miyoo-frame:["#cross","#inner"]' } },
      ],
    },
  });
  b.flushRaf();
  let msg = b.plain(b.signals.filter(item => item.type === 'link-anchors').at(-1));
  assert.equal(msg.anchors['l-cross'].status, 'not-found');
  // 构造子帧 token/frameId 回信。
  const helloReply = b.listeners.get('message');
  const frameObj = initMsg[0];
  assert.ok(frameObj);
  helloReply({
    source: frameWindow, origin: 'https://canvas.example',
    data: {
      channel: 'miyoo-bridge/1', type: 'link-anchors', frameId: frameObj.frameId, token: frameObj.token,
      anchors: { 'l-in': { status: 'resolved', rect: { x: 10, y: 20, w: 80, h: 30 }, viewport: { w: 296, h: 396 } } },
    },
  });
  b.flushRaf();
  msg = b.plain(b.signals.filter(item => item.type === 'link-anchors').at(-1));
  assert.deepEqual(msg.anchors['l-in'], {
    status: 'resolved', rect: { x: 52, y: 122, w: 80, h: 30 }, viewport: { w: 390, h: 844 },
  });
});


test('[业务] 页面桥私有参数过滤、大小写与分词边界及同文档判定', () => {
  const b = stackBridge({ route: '/list?page=1' });
  const origin = appOrigin;
  const currentHref = origin + '/list?page=1';
  const classify = (href, target = '', opts = {}) => b.classify(href, target, { currentHref, origin, themeParam: 'theme', ...opts });

  // 正常同源整页导航与 target="_blank" 允许压栈
  assert.deepEqual(classify('/detail?id=9'), { intercept: true, url: origin + '/detail?id=9' });
  assert.deepEqual(classify('/detail', '_blank'), { intercept: true, url: origin + '/detail' });
  // 分词边界反例：monkey / keyboard / barcode / design 不应因包含 key/code/sign 被放行
  assert.deepEqual(classify('/item?monkey=1&keyboard=2&barcode=3&design=4'), {
    intercept: true, url: origin + '/item?monkey=1&keyboard=2&barcode=3&design=4',
  });

  // 私有参数放行：userinfo、__miyoo*、themeParam、分词敏感词（含驼峰、下划线、短横线、全大写）
  for (const href of [
    `https://user:pass@app--proj.${CANVAS_HOSTNAME}:47631/detail`,
    '/detail?__miyoo=1',
    '/detail?__MIYOO_TOKEN=abc',
    '/detail?theme=dark',
    '/detail?token=abc',
    '/detail?tokenId=abc',
    '/detail?access_token=abc',
    '/detail?x-auth-header=1',
    '/detail?XAuthToken=1',
    '/detail?session=1',
    '/detail?sessionId=1',
    '/detail?sid=1',
    '/detail?ticket=1',
    '/detail?password=1',
    '/detail?passwd=1',
    '/detail?clientSecret=1',
    '/detail?signature=1',
    '/detail?urlSign=1',
    '/detail?OAUTHCode=1',
    '/detail?api-key=1',
    '/detail?credential=1',
  ]) {
    assert.deepEqual(classify(href), { intercept: false }, href);
  }

  // 跨源、非 http(s)、同文档 hash、download、命名 target 不拦截
  for (const [href, target, opts] of [
    ['https://other.example/detail', '', {}],
    ['mailto:hi@example.com', '', {}],
    ['javascript:void(0)', '', {}],
    ['/list?page=1#section', '', {}],
    ['#only-hash', '', {}],
    ['/detail', '_top', {}],
    ['/detail', 'namedFrame', {}],
    ['/detail.pdf', '', { hasDownload: true }],
  ]) {
    assert.deepEqual(classify(href, target, opts), { intercept: false }, href + ' ' + target);
  }
});

test('[业务] 页面桥拦截 click、window.open、navigate，放行 pushState 并按层内历史优先级返回', async () => {
  const b = stackBridge({ canGoBackValues: [true, false] });
  await b.send({ type: 'init' });
  await b.send({
    type: 'safeAreaUpdate',
    safeArea: { top: 47, right: 0, bottom: 0, left: 0 },
    isPc: false,
    stackEnabled: true,
    hasStackParent: true,
  });

  // <a> 点击（普通同源与 _blank）触发 push-page 并阻止默认跳转
  const click = b.docListeners.get('click');
  let prevented = false;
  click({
    button: 0, defaultPrevented: false,
    target: { closest: () => ({ getAttribute: k => ({ href: '/detail?id=1', target: '_blank' }[k] ?? null), hasAttribute: () => false }) },
    preventDefault() { prevented = true; },
  });
  assert.equal(prevented, true);
  assert.equal(b.signals.filter(m => m.type === 'push-page').at(-1).url, `${appOrigin}/detail?id=1`);

  // SPA 已 preventDefault 时不拦截
  const pushCountBefore = b.signals.filter(m => m.type === 'push-page').length;
  click({
    button: 0, defaultPrevented: true,
    target: { closest: () => ({ getAttribute: () => '/spa', hasAttribute: () => false }) },
    preventDefault() {},
  });
  assert.equal(b.signals.filter(m => m.type === 'push-page').length, pushCountBefore);

  // window.open 拦截同源并放行私有参数
  assert.equal(b.window.open('/sub?monkey=ok', '_blank'), null);
  assert.equal(b.signals.filter(m => m.type === 'push-page').at(-1).url, `${appOrigin}/sub?monkey=ok`);
  assert.notEqual(b.window.open('/sub?tokenId=secret', '_blank'), null);
  assert.equal(b.getOpenCalls().length, 1);

  // window.navigation navigate 事件拦截程序化跳转，但忽略 pushState 引起的 navigate
  const navHandler = b.navigationEvents.find(([name]) => name === 'navigate')[1];
  let navPrevented = false;
  navHandler({
    canIntercept: true, hashChange: false, formData: null, downloadRequest: null, navigationType: 'replace',
    destination: { url: `${appOrigin}/programmatic` },
    preventDefault() { navPrevented = true; },
  });
  assert.equal(navPrevented, true);
  assert.equal(b.signals.filter(m => m.type === 'push-page').at(-1).url, `${appOrigin}/programmatic`);

  // pushState 本身不发 push-page
  const beforePushState = b.signals.filter(m => m.type === 'push-page').length;
  b.history.pushState({}, '', '/spa-step');
  assert.equal(b.signals.filter(m => m.type === 'push-page').length, beforePushState);

  // history.back(): 层内有历史时先消费原 history.back，不弹栈；无层内历史时发 pop-page
  b.history.back();
  assert.equal(b.getNativeBackCalls(), 1);
  assert.equal(b.signals.filter(m => m.type === 'pop-page').length, 0);

  b.setCanGoBackIndex(1); // canGoBack === false
  b.history.back();
  assert.equal(b.getNativeBackCalls(), 1);
  assert.equal(b.signals.filter(m => m.type === 'pop-page').length, 1);
});

test('[业务] 精简 DOM 下页面桥仍能回读 SVG 填色、编辑并还原', async () => {
  for (const tag of ['svg', 'rect']) {
    const { apply, bind, inline } = bridge(tag);
    await bind();
    for (const fill of ['blue', 'red', null]) {
      const reply = await apply({ fill });
      assert.equal(reply.ok, true, reply.error);
      assert.equal(reply.result.element.tag, tag);
      assert.equal(reply.result.element.styles.fill.computed, fill ?? '');
      assert.equal(inline.getPropertyValue('fill'), fill ?? '');
    }
  }
});
