import test from 'node:test';
import assert from 'node:assert/strict';
import { installContainerModule } from '../src/bridge/container.js';
import { installNestedModule } from '../src/bridge/nested.js';

test('[业务] bridge/container：安全区更新时同步刷新桥注入的 query 模板参数而不覆盖显式业务参数（#207）', () => {
  const savedWindow = globalThis.window;
  const savedDoc = globalThis.document;
  const savedLoc = globalThis.location;
  const savedHistory = globalThis.history;
  const storage = new Map();
  const location = { href: 'http://proxy.local/detail?client_type=android', pathname: '/detail', search: '?client_type=android', hash: '#top' };
  const history = {
    state: null,
    replaceState(_state, _unused, url) {
      const parsed = new URL(url, 'http://proxy.local');
      location.pathname = parsed.pathname;
      location.search = parsed.search;
      location.hash = parsed.hash;
      location.href = parsed.href;
    },
  };
  const container = {
    kind: 'app',
    fullscreen: { param: 'navigatorType', value: '1' },
    query: { client_type: '${clientType}', status_bar_height: '${top}', app_ver: '${version}' },
    storage: { safeCache: '{"top":${top},"bottom":${bottom}}' },
    vars: { clientType: 'ios', version: '1.0' },
  };
  globalThis.window = {
    localStorage: {
      getItem: k => storage.get(k) ?? null,
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: k => storage.delete(k),
    },
    dispatchEvent: () => {},
  };
  globalThis.document = {
    documentElement: { style: { setProperty: () => {}, removeProperty: () => {} } },
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    head: { appendChild: () => {} },
    addEventListener: () => {},
  };
  globalThis.location = location;
  globalThis.history = history;
  try {
    const ctx = {
      script: { dataset: { miyooContainer: JSON.stringify(container) } },
      boardId: 'page-detail',
      isPc: false,
      rewriteEnabled: true,
      currentSafeArea: { top: 0, right: 0, bottom: 0, left: 0 },
      boardTheme: 'light',
      miyooOverlaySelector: '[data-miyoo-overlay]',
      appendRawParam: (search, name, value) => (search ? `${search}&` : '?') + `${encodeURIComponent(name)}=${encodeURIComponent(value)}`,
      paramName: part => decodeURIComponent(part.split('=', 1)[0].replace(/\+/g, ' ')),
      later: () => 0,
      unlater: () => {},
    };
    installContainerModule(ctx);
    assert.equal(location.search, '?client_type=android&status_bar_height=0&app_ver=1.0&navigatorType=1');
    assert.equal(storage.get('safeCache'), '{"top":0,"bottom":0}');

    ctx.applyContainerSafeAreaUpdate({
      isPc: false,
      safeArea: { top: 59, right: 0, bottom: 34, left: 0 },
      deviceSafeArea: { top: 59, right: 0, bottom: 34, left: 0 },
      clientType: 'ios',
      version: '2.0',
    });
    assert.equal(location.search, '?client_type=android&status_bar_height=59&app_ver=2.0&navigatorType=1');
    assert.equal(location.hash, '#top');
    assert.equal(storage.get('safeCache'), '{"top":59,"bottom":34}');
  } finally {
    globalThis.window = savedWindow;
    globalThis.document = savedDoc;
    globalThis.location = savedLoc;
    globalThis.history = savedHistory;
  }
});

test('[业务] bridge/nested：注入同源子 iframe 桥脚本时显式传递零安全区及 PC/改写开关（#207）', () => {
  const savedWindow = globalThis.window;
  const savedDoc = globalThis.document;
  const createdScripts = [];
  const makeFrame = (docUrl = 'http://proxy.local/embed') => {
    const attrs = new Set();
    const childDoc = {
      URL: docUrl,
      documentElement: { hasAttribute: name => attrs.has(name) },
      head: { append: node => createdScripts.push(node) },
      querySelector: () => null,
      createElement: () => {
        const node = { dataset: {}, src: '' };
        return node;
      },
    };
    return {
      isConnected: true,
      hasAttribute: () => true,
      contentDocument: childDoc,
      contentWindow: { origin: 'http://proxy.local' },
      addEventListener: () => {},
      removeEventListener: () => {},
    };
  };
  globalThis.window = { origin: 'http://proxy.local' };
  try {
    const frameMobile = makeFrame();
    globalThis.document = { querySelectorAll: () => [frameMobile] };
    const ctxMobile = { bridgeURL: 'http://proxy.local/__miyoo/bridge.js', sandboxed: false, isPc: false, rewriteEnabled: true, scheduleAnchors: () => {} };
    installNestedModule(ctxMobile);
    ctxMobile.scanNested();
    assert.equal(createdScripts[0].dataset.miyooSafeArea, '{"top":0,"right":0,"bottom":0,"left":0}');
    assert.equal(createdScripts[0].dataset.miyooPc, undefined);
    assert.equal(createdScripts[0].dataset.miyooSafeAreaRewrite, undefined);

    const framePc = makeFrame();
    globalThis.document = { querySelectorAll: () => [framePc] };
    const ctxPc = { bridgeURL: 'http://proxy.local/__miyoo/bridge.js', sandboxed: false, isPc: true, rewriteEnabled: false, scheduleAnchors: () => {} };
    installNestedModule(ctxPc);
    ctxPc.scanNested();
    assert.equal(createdScripts[1].dataset.miyooPc, 'true');
    assert.equal(createdScripts[1].dataset.miyooSafeArea, undefined);
    assert.equal(createdScripts[1].dataset.miyooSafeAreaRewrite, 'false');
  } finally {
    globalThis.window = savedWindow;
    globalThis.document = savedDoc;
  }
});

test('[业务] bridge/container：运行态切机型同步切换 URL 参数与 iOS/Android 旧原生桥接（#227）', () => {
  const savedWindow = globalThis.window;
  const savedDoc = globalThis.document;
  const savedLoc = globalThis.location;
  const savedHistory = globalThis.history;
  const storage = new Map();
  const location = { href: 'http://proxy.local/detail', pathname: '/detail', search: '', hash: '' };
  const history = {
    state: null,
    replaceState(_state, _unused, url) {
      const parsed = new URL(url, 'http://proxy.local');
      location.pathname = parsed.pathname;
      location.search = parsed.search;
      location.hash = parsed.hash;
      location.href = parsed.href;
    },
  };
  const container = {
    kind: 'app',
    query: { client_type: '${clientType}' },
    storage: { clientCache: '${clientType}' },
    bridge: {
      global: 'AppBridge',
      handlers: {},
      legacy: {
        webkitHandler: 'webViewApp',
        nativeObject: 'AndroidBridge',
        nativeMethod: 'postMessage',
        calls: { 29: { action: 'none' } },
      },
    },
    vars: { clientType: 'ios' },
  };
  const win = {
    localStorage: {
      getItem: k => storage.get(k) ?? null,
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: k => storage.delete(k),
    },
    dispatchEvent: () => {},
  };
  globalThis.window = win;
  globalThis.document = {
    documentElement: { style: { setProperty: () => {}, removeProperty: () => {} } },
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    head: { appendChild: () => {} },
    addEventListener: () => {},
  };
  globalThis.location = location;
  globalThis.history = history;
  try {
    const ctx = {
      script: { dataset: { miyooContainer: JSON.stringify(container) } },
      boardId: 'page-detail',
      isPc: false,
      rewriteEnabled: true,
      currentSafeArea: { top: 47, right: 0, bottom: 34, left: 0 },
      boardTheme: 'light',
      miyooOverlaySelector: '[data-miyoo-overlay]',
      appendRawParam: (search, name, value) => (search ? `${search}&` : '?') + `${encodeURIComponent(name)}=${encodeURIComponent(value)}`,
      paramName: part => decodeURIComponent(part.split('=', 1)[0].replace(/\+/g, ' ')),
      later: () => 0,
      unlater: () => {},
    };
    installContainerModule(ctx);

    // 首帧 iOS：query 为 client_type=ios，挂载 webkitHandler，不挂载 Android nativeObject
    assert.equal(location.search, '?client_type=ios');
    assert.equal(storage.get('clientCache'), 'ios');
    assert.equal(typeof win.webkit?.messageHandlers?.webViewApp?.postMessage, 'function');
    assert.equal(win.AndroidBridge, undefined);

    // 运行态切到 Pixel/Android：query 同步改为 android，卸载 webkitHandler 并挂载 Android nativeObject
    ctx.applyContainerSafeAreaUpdate({
      isPc: false,
      safeArea: { top: 24, right: 0, bottom: 24, left: 0 },
      deviceSafeArea: { top: 24, right: 0, bottom: 24, left: 0 },
      clientType: 'android',
    });
    assert.equal(location.search, '?client_type=android');
    assert.equal(storage.get('clientCache'), 'android');
    assert.equal(win.webkit?.messageHandlers?.webViewApp, undefined);
    assert.equal(typeof win.AndroidBridge?.postMessage, 'function');

    // 运行态切回 iPhone/iOS：卸载 Android nativeObject 并重新挂载 webkitHandler
    ctx.applyContainerSafeAreaUpdate({
      isPc: false,
      safeArea: { top: 62, right: 0, bottom: 34, left: 0 },
      deviceSafeArea: { top: 62, right: 0, bottom: 34, left: 0 },
      clientType: 'ios',
    });
    assert.equal(location.search, '?client_type=ios');
    assert.equal(storage.get('clientCache'), 'ios');
    assert.equal(typeof win.webkit?.messageHandlers?.webViewApp?.postMessage, 'function');
    assert.equal(win.AndroidBridge?.postMessage, undefined);
  } finally {
    globalThis.window = savedWindow;
    globalThis.document = savedDoc;
    globalThis.location = savedLoc;
    globalThis.history = savedHistory;
  }
});

test('[业务] bridge/container：运行期动态切换 inset 与 cover 实时生效且不污染原始 viewport-fit 并同步同源子 iframe', () => {
  const savedWindow = globalThis.window;
  const savedDoc = globalThis.document;
  const savedLoc = globalThis.location;
  const savedHistory = globalThis.history;
  const props = new Map();
  const safeStyleEl = { id: 'miyoo-safe-style', textContent: '' };
  let metaContent = 'width=device-width, initial-scale=1';
  const viewportMeta = {
    getAttribute: name => (name === 'content' ? metaContent : null),
    setAttribute: (name, value) => { if (name === 'content') metaContent = value; },
    get content() { return metaContent; },
    set content(value) { metaContent = value; },
  };
  const nestedPosted = [];
  const childScripts = [];
  const childDoc = {
    URL: 'http://proxy.local/child',
    documentElement: { hasAttribute: () => true },
    head: { append: node => childScripts.push(node) },
    querySelector: () => null,
    createElement: () => ({ dataset: {}, src: '' }),
  };
  const childFrame = {
    isConnected: true,
    hasAttribute: () => true,
    contentDocument: childDoc,
    contentWindow: {
      origin: 'http://proxy.local',
      postMessage: (msg, origin) => nestedPosted.push({ msg, origin }),
    },
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  globalThis.window = { origin: 'http://proxy.local', dispatchEvent: () => {} };
  globalThis.document = {
    documentElement: {
      style: {
        setProperty: (k, v) => props.set(k, v),
        removeProperty: k => props.delete(k),
      },
    },
    head: { appendChild: () => {} },
    getElementById: id => (id === 'miyoo-safe-style' ? safeStyleEl : null),
    querySelector: sel => (sel === 'meta[name="viewport" i]' ? viewportMeta : null),
    querySelectorAll: sel => (sel === 'iframe' ? [childFrame] : []),
    addEventListener: () => {},
  };
  globalThis.location = { href: 'http://proxy.local/', pathname: '/', search: '', hash: '' };
  globalThis.history = { state: null, replaceState: () => {} };
  try {
    const ctx = {
      script: { dataset: { miyooSafeAreaMode: 'inset', miyooViewportFit: 'auto' } },
      bridgeURL: 'http://proxy.local/__miyoo/bridge.js',
      sandboxed: false,
      boardId: 'b-h5',
      isPc: false,
      rewriteEnabled: true,
      currentSafeArea: { top: 0, right: 0, bottom: 0, left: 0 },
      boardTheme: 'light',
      miyooOverlaySelector: '[data-miyoo-overlay]',
      appendRawParam: (search, name, value) => (search ? `${search}&` : '?') + `${name}=${value}`,
      paramName: part => part.split('=', 1)[0],
      scheduleAnchors: () => {},
      later: () => 0,
      unlater: () => {},
    };
    installContainerModule(ctx);
    installNestedModule(ctx);
    ctx.scanNested();

    // 初始 inset：安全区全 0，不向 meta 强塞 viewport-fit=cover
    assert.equal(props.get('--miyoo-safe-top'), '0px');
    assert.equal(metaContent, 'width=device-width, initial-scale=1');
    assert.equal(ctx.detectViewportFit(), 'auto');
    assert.deepEqual(nestedPosted[0].msg.initialSafeArea.safeArea, { top: 0, right: 0, bottom: 0, left: 0 });
    assert.equal(nestedPosted[0].msg.initialSafeArea.safeAreaMode, 'inset');

    // 动态切换至 cover：实时下发 62/34px，更新 #miyoo-safe-style，同步转发给同源子 iframe，且原始 detectViewportFit 仍保持 auto
    ctx.applyContainerSafeAreaUpdate({
      isPc: false,
      safeAreaMode: 'cover',
      safeArea: { top: 62, right: 0, bottom: 34, left: 0 },
      deviceSafeArea: { top: 62, right: 0, bottom: 34, left: 0 },
    });
    assert.equal(props.get('--miyoo-safe-top'), '62px');
    assert.equal(props.get('--miyoo-safe-bottom'), '34px');
    assert.match(safeStyleEl.textContent, /--miyoo-safe-top:62px;--miyoo-safe-right:0px;--miyoo-safe-bottom:34px;--miyoo-safe-left:0px;/);
    assert.equal(globalThis.window.__MIYOO_SAFE_AREA__.top, 62);
    assert.match(metaContent, /viewport-fit=cover/);
    assert.equal(ctx.detectViewportFit(), 'auto', '运行期注入 viewport-fit=cover 不得污染页面原始 viewportFit');
    const coverNestedMsg = nestedPosted.at(-1).msg;
    assert.equal(coverNestedMsg.type, 'safeAreaUpdate');
    assert.equal(coverNestedMsg.safeAreaMode, 'cover');
    assert.deepEqual(coverNestedMsg.safeArea, { top: 62, right: 0, bottom: 34, left: 0 });

    // 切回 inset：安全区立即归 0，meta 还原原始值，同源子 iframe 同步归 0
    ctx.applyContainerSafeAreaUpdate({
      isPc: false,
      safeAreaMode: 'inset',
      safeArea: { top: 0, right: 0, bottom: 0, left: 0 },
      deviceSafeArea: { top: 62, right: 0, bottom: 34, left: 0 },
    });
    assert.equal(props.get('--miyoo-safe-top'), '0px');
    assert.equal(props.get('--miyoo-safe-bottom'), '0px');
    assert.equal(globalThis.window.__MIYOO_SAFE_AREA__.top, 0);
    assert.equal(metaContent, 'width=device-width, initial-scale=1');
    const insetNestedMsg = nestedPosted.at(-1).msg;
    assert.equal(insetNestedMsg.type, 'safeAreaUpdate');
    assert.equal(insetNestedMsg.safeAreaMode, 'inset');
    assert.deepEqual(insetNestedMsg.safeArea, { top: 0, right: 0, bottom: 0, left: 0 });
  } finally {
    globalThis.window = savedWindow;
    globalThis.document = savedDoc;
    globalThis.location = savedLoc;
    globalThis.history = savedHistory;
  }
});

