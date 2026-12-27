import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { canvasRoot, loadBundledModule } from '../helpers/esbuild-test-helper.mjs';
import {
  DOCS_BROWSER_PANE_KIND,
  createProjectLinksStore,
  deriveTabTitle,
  mapKeyEventToCdp,
  mapWheelEventToCdp,
  normalizeBrowserUrl,
} from '../../src/docs-browser/docs-browser-model.mjs';
import { createCapabilityGate } from '../../src/workspace/capabilities.mjs';
import {
  createInitialRightPaneState,
  openRightTab,
  readWorkspaceLayoutPrefs,
  resolveRightTabWidth,
  writeRightWidthsPref,
} from '../../src/workspace/workspace-layout-model.mjs';
import { createNewMenuRegistry, createRightPaneRegistry } from '../../src/workspace/workspace-registry.mjs';

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: key => (map.has(key) ? map.get(key) : null),
    setItem: (key, val) => map.set(key, String(val)),
    removeItem: key => map.delete(key),
  };
}

test('normalizeBrowserUrl 自动补齐协议并拦截非法/危险协议', () => {
  assert.equal(normalizeBrowserUrl('feishu.cn/docx/123'), 'https://feishu.cn/docx/123');
  assert.equal(normalizeBrowserUrl('https://docs.example.com/a?x=1'), 'https://docs.example.com/a?x=1');
  assert.equal(normalizeBrowserUrl('localhost:3000/spec'), 'http://localhost:3000/spec');
  assert.equal(normalizeBrowserUrl('javascript:alert(1)'), null);
  assert.equal(normalizeBrowserUrl('file:///etc/hosts'), null);
  assert.equal(normalizeBrowserUrl('   '), null);
});

test('deriveTabTitle 优先使用真实页面标题，空标题时回退域名', () => {
  assert.equal(deriveTabTitle('飞书需求文档', 'https://feishu.cn/docx/1'), '飞书需求文档');
  assert.equal(deriveTabTitle('', 'https://www.feishu.cn/docx/1'), 'feishu.cn');
  assert.equal(deriveTabTitle('about:blank', ''), '网页文档');
});

test('createProjectLinksStore 按项目 slug 隔离持久化常用链接并去重置顶', () => {
  const storage = createMemoryStorage();
  const storeA = createProjectLinksStore(storage, 'project-alpha');
  const storeB = createProjectLinksStore(storage, 'project-beta');

  storeA.record({ url: 'https://feishu.cn/docx/1', title: 'PRD v1' });
  storeA.record({ url: 'https://feishu.cn/docx/2', title: '接口文档' });
  storeA.record({ url: 'https://feishu.cn/docx/1', title: 'PRD v2' });
  storeB.record({ url: 'https://example.com/spec', title: 'Beta 规格' });

  const listA = storeA.list();
  assert.equal(listA.length, 2);
  assert.equal(listA[0].url, 'https://feishu.cn/docx/1');
  assert.equal(listA[0].title, 'PRD v2');
  assert.equal(storeB.list().length, 1);
  assert.equal(storeB.list()[0].url, 'https://example.com/spec');

  storeA.remove('https://feishu.cn/docx/2');
  assert.equal(storeA.list().length, 1);
});

test('mapWheelEventToCdp 与 mapKeyEventToCdp 准确映射平滑滚轮与快捷键命令', () => {
  const wheel = mapWheelEventToCdp(
    { clientX: 250, clientY: 310, deltaX: -1.5, deltaY: 42.25, deltaMode: 0, metaKey: true },
    { left: 100, top: 60, height: 700 },
  );
  assert.deepEqual(wheel, {
    type: 'mouseWheel',
    x: 150,
    y: 250,
    deltaX: -1.5,
    deltaY: 42.25,
    modifiers: 4,
  });

  const cmdC = mapKeyEventToCdp({ key: 'c', code: 'KeyC', metaKey: true }, 'rawKeyDown');
  assert.deepEqual(cmdC.commands, ['copy']);
  assert.equal(cmdC.modifiers, 4);

  const cmdShiftZ = mapKeyEventToCdp({ key: 'z', code: 'KeyZ', metaKey: true, shiftKey: true }, 'rawKeyDown');
  assert.deepEqual(cmdShiftZ.commands, ['redo']);
  assert.equal(cmdShiftZ.modifiers, 12);
});

test('docs-browser 右栏注册支持多开 Tab 保活、宽幅 360-960 宽度记忆与公网门控', () => {
  const newMenu = createNewMenuRegistry();
  const rightPanes = createRightPaneRegistry();
  newMenu.register({
    id: DOCS_BROWSER_PANE_KIND,
    section: 'pane',
    paneKind: DOCS_BROWSER_PANE_KIND,
    label: '网页文档',
    icon: 'Globe',
  });
  rightPanes.register({
    kind: DOCS_BROWSER_PANE_KIND,
    label: '网页文档',
    icon: 'Globe',
    singleton: false,
    addable: true,
    defaultWidth: 560,
    minWidth: 360,
    maxWidth: 960,
    render: () => null,
  });

  assert.equal(newMenu.paneItems().length, 1);
  assert.equal(rightPanes.addable().length, 1);

  let state = createInitialRightPaneState();
  state = openRightTab(state, rightPanes, DOCS_BROWSER_PANE_KIND, { seq: 1 });
  state = openRightTab(state, rightPanes, DOCS_BROWSER_PANE_KIND, { seq: 2 });
  assert.equal(state.tabs.length, 2);
  assert.equal(state.activeTabId, 'docs-browser-2');

  const storage = createMemoryStorage();
  writeRightWidthsPref(storage, { [DOCS_BROWSER_PANE_KIND]: 820 });
  const prefs = readWorkspaceLayoutPrefs(storage);
  assert.equal(prefs.rightWidthsByKind[DOCS_BROWSER_PANE_KIND], 820);
  assert.equal(resolveRightTabWidth(state.tabs[0], rightPanes, prefs.rightWidthsByKind), 820);

  const localGate = createCapabilityGate({ serverMode: 'local' });
  const publicGate = createCapabilityGate({ serverMode: 'public-review', capabilities: ['canvas:view', 'docs:browser'] });
  assert.equal(localGate.canUseDocsBrowser, true);
  assert.equal(publicGate.canUseDocsBrowser, false);
});

test('BrowserViewport 支持注入自定义桌面端 adapter，DocsBrowserPane 地址栏不常驻外链按钮', async () => {
  const { BrowserViewport } = await loadBundledModule(path.join(canvasRoot, 'src/docs-browser/browser-viewport.jsx'));
  const { DocsBrowserPane } = await loadBundledModule(path.join(canvasRoot, 'src/docs-browser/docs-browser-pane.jsx'));
  const { MiYooProvider, canvasTheme } = await loadBundledModule(path.join(canvasRoot, 'src/ui/controls.jsx'));

  function MockWebContentsAdapter({ tabId, initialUrl }) {
    return React.createElement('div', { 'data-testid': 'desktop-webcontents', 'data-tab': tabId, 'data-url': initialUrl }, 'native-view');
  }

  const viewportHtml = renderToStaticMarkup(
    React.createElement(BrowserViewport, {
      adapter: MockWebContentsAdapter,
      tabId: 'docs-1',
      initialUrl: 'https://feishu.cn/docx/demo',
    }),
  );
  assert.match(viewportHtml, /data-testid="desktop-webcontents"/);
  assert.match(viewportHtml, /https:\/\/feishu\.cn\/docx\/demo/);

  const paneHtml = renderToStaticMarkup(
    React.createElement(
      MiYooProvider,
      { theme: canvasTheme },
      React.createElement(DocsBrowserPane, {
        tab: { id: 'docs-1', kind: DOCS_BROWSER_PANE_KIND },
        projectSlug: 'demo',
        storage: createMemoryStorage(),
        viewportAdapter: MockWebContentsAdapter,
      }),
    ),
  );
  assert.match(paneHtml, /data-testid="docs-browser-toolbar"/);
  assert.match(paneHtml, /data-testid="docs-browser-links-btn"/);
  assert.doesNotMatch(paneHtml, /在系统浏览器打开/);
});
