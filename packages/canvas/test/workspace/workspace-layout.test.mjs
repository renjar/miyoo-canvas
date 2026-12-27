import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { buildAndStop, canvasRoot, createNodeBundlePlugin, loadBundledModule } from '../helpers/esbuild-test-helper.mjs';
import {
  CANVAS_MIN_WIDTH,
  LEFT_DEFAULT_WIDTH,
  LEFT_RAIL_WIDTH,
  activateRightTab,
  closeRightTab,
  closeRightTabsByKind,
  computeResponsiveLayout,
  createInitialRightPaneState,
  openRightTab,
  readWorkspaceLayoutPrefs,
  resolveRightTabWidth,
  toggleRightPaneFullscreen,
  writeLeftCollapsedPref,
  writeLeftWidthPref,
  writeRightWidthsPref,
} from '../../src/workspace/workspace-layout-model.mjs';
import {
  createLeftTopSlotRegistry,
  createRightPaneRegistry,
} from '../../src/workspace/workspace-registry.mjs';

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: key => (map.has(key) ? map.get(key) : null),
    setItem: (key, val) => { map.set(key, String(val)); },
    removeItem: key => { map.delete(key); },
  };
}

test('[持久化] 布局状态记忆保留左栏展开/宽度与右栏各类型宽度，绝不锁死全屏画布与右栏全屏（#244）', () => {
  const storage = createMemoryStorage();
  assert.deepEqual(readWorkspaceLayoutPrefs(storage), {
    leftCollapsed: false,
    leftWidth: LEFT_DEFAULT_WIDTH,
    rightWidthsByKind: {},
  });

  writeLeftCollapsedPref(storage, true);
  writeLeftWidthPref(storage, 260);
  writeRightWidthsPref(storage, { inspector: 310, changes: 420 });

  const restored = readWorkspaceLayoutPrefs(storage);
  assert.equal(restored.leftCollapsed, true);
  assert.equal(restored.leftWidth, 260);
  assert.deepEqual(restored.rightWidthsByKind, { inspector: 310, changes: 420 });
  assert.equal('canvasFullscreen' in restored, false);
  assert.equal('rightFullscreen' in restored, false);
});

test('[业务] 窄窗挤压保底：中栏画布最小 360px，优先自动收窄左栏为 48px，再限制右栏最大宽度不出横向滚动条（#244）', () => {
  // 宽屏 1440：三栏全展开，不触发自动收窄
  const wide = computeResponsiveLayout({
    viewportWidth: 1440,
    leftCollapsedPref: false,
    leftWidthPref: 240,
    rightOpen: true,
    rightPreferredWidth: 360,
  });
  assert.equal(wide.autoCollapsedLeft, false);
  assert.equal(wide.leftEffectiveCollapsed, false);
  assert.equal(wide.leftEffectiveWidth, 240);
  assert.equal(wide.rightEffectiveWidth, 360);
  assert.ok(wide.canvasWidth >= CANVAS_MIN_WIDTH);

  // 中等窄窗 920（240 + 360 + 360 + 8 = 968 > 920）：优先自动将左栏缩为 48px，右栏保住 360px
  const medium = computeResponsiveLayout({
    viewportWidth: 920,
    leftCollapsedPref: false,
    leftWidthPref: 240,
    rightOpen: true,
    rightPreferredWidth: 360,
  });
  assert.equal(medium.autoCollapsedLeft, true);
  assert.equal(medium.leftEffectiveCollapsed, true);
  assert.equal(medium.leftEffectiveWidth, LEFT_RAIL_WIDTH);
  assert.equal(medium.rightEffectiveWidth, 360);
  assert.ok(medium.canvasWidth >= CANVAS_MIN_WIDTH);

  // 极窄窗 700（48 + 360 + 4 = 412，剩 288 给右栏）：限制右栏最大宽度为 288，确保零横向滚动条
  const narrow = computeResponsiveLayout({
    viewportWidth: 700,
    leftCollapsedPref: false,
    leftWidthPref: 240,
    rightOpen: true,
    rightPreferredWidth: 420,
  });
  assert.equal(narrow.leftEffectiveWidth, LEFT_RAIL_WIDTH);
  assert.equal(narrow.rightEffectiveWidth, 288);
  assert.equal(narrow.canvasWidth, CANVAS_MIN_WIDTH);
  assert.ok(narrow.leftEffectiveWidth + narrow.canvasWidth + narrow.rightEffectiveWidth <= 700);

  // 一键全屏画布：隐藏左栏与右栏，画布铺满 100% 视口
  const full = computeResponsiveLayout({
    viewportWidth: 1280,
    leftCollapsedPref: false,
    leftWidthPref: 240,
    rightOpen: true,
    rightPreferredWidth: 360,
    canvasFullscreen: true,
  });
  assert.equal(full.leftEffectiveWidth, 0);
  assert.equal(full.rightEffectiveWidth, 0);
  assert.equal(full.canvasWidth, 1280);
});

test('[业务] 右栏多标签状态机：单例去重、多开独立、按类型记忆宽度、切 Tab 保活与全屏切换（#244）', () => {
  const registry = createRightPaneRegistry([
    { kind: 'inspector', label: '属性', singleton: true, defaultWidth: 300, minWidth: 260, maxWidth: 460, render: () => null },
    { kind: 'changes', label: '变更清单', singleton: true, defaultWidth: 360, minWidth: 300, maxWidth: 560, render: () => null },
    { kind: 'browser', label: '网页', singleton: false, addable: true, defaultWidth: 480, minWidth: 320, maxWidth: 640, render: () => null },
  ]);

  let state = createInitialRightPaneState();
  state = openRightTab(state, registry, 'inspector');
  state = openRightTab(state, registry, 'inspector');
  assert.equal(state.tabs.length, 1, '单例面板重复打开不产生重复标签');

  state = openRightTab(state, registry, 'changes');
  state = openRightTab(state, registry, 'browser', { seq: 1 });
  state = openRightTab(state, registry, 'browser', { seq: 2 });
  assert.equal(state.tabs.length, 4, '多开面板允许独立打开多个标签');
  assert.equal(state.activeTabId, 'browser-2');

  // 按类型各自记忆宽度
  const widths = { inspector: 290, browser: 520 };
  assert.equal(resolveRightTabWidth(state.tabs[0], registry, widths), 290);
  assert.equal(resolveRightTabWidth(state.tabs[1], registry, widths), 360);
  assert.equal(resolveRightTabWidth(state.tabs[2], registry, widths), 520);

  // 切换 Tab 与右栏全屏
  state = activateRightTab(state, 'changes');
  assert.equal(state.activeTabId, 'changes');
  state = toggleRightPaneFullscreen(state);
  assert.equal(state.fullscreen, true);

  // 关闭所有标签后自动复位 fullscreen=false
  state = closeRightTabsByKind(state, 'browser');
  state = closeRightTab(state, 'changes');
  state = closeRightTab(state, 'inspector');
  assert.deepEqual(state, { tabs: [], activeTabId: null, fullscreen: false });
});

test('[业务] WorkspaceRightPane 渲染 TabList、末尾 + 号、全屏切换与切 Tab 保活（hidden 不卸载）（#244）', async () => {
  const { WorkspaceRightPane } = await loadBundledModule('src/workspace/workspace-right-pane.jsx', {
    shimReactDom: true,
    jsx: 'automatic',
  });
  const registry = createRightPaneRegistry([
    { kind: 'inspector', label: '属性', icon: 'SlidersHorizontal', singleton: true, render: () => React.createElement('div', null, 'INSPECTOR_BODY') },
    { kind: 'changes', label: '变更清单', icon: 'ListTodo', singleton: true, render: () => React.createElement('div', null, 'CHANGES_BODY') },
    { kind: 'browser', label: '网页', icon: 'Globe', singleton: false, addable: true, render: () => React.createElement('div', null, 'BROWSER_BODY') },
  ]);
  const html = renderToStaticMarkup(React.createElement(WorkspaceRightPane, {
    tabs: [
      { id: 'inspector', kind: 'inspector', title: '属性' },
      { id: 'changes', kind: 'changes', title: '变更清单' },
    ],
    activeTabId: 'inspector',
    fullscreen: false,
    width: 340,
    maxWidth: 560,
    registry,
    addableItems: [{ id: 'browser', kind: 'browser', label: '网页', icon: 'Globe' }],
  }));
  assert.match(html, /data-testid="workspace-right-pane"/);
  assert.match(html, /data-testid="workspace-split-resizer"/);
  assert.match(html, /data-testid="right-pane-add-btn"/);
  assert.match(html, /data-testid="right-pane-fullscreen-btn"/);
  // 两个标签均保持挂载（保活），非激活标签使用 hidden
  assert.match(html, /INSPECTOR_BODY/);
  assert.match(html, /CHANGES_BODY/);
  assert.match(html, /data-testid="right-tabpanel-changes"[^>]*hidden/);
});

test('[业务] WorkspaceLeftNav：topSlot 无挂载不占高度、有挂载适配展开/窄条，公网评审仅保留场景列表（#244）', async () => {
  const { WorkspaceLeftNav, buildLeftNewMenuItems } = await loadBundledModule('src/workspace/workspace-left-nav.jsx', {
    shimReactDom: true,
    jsx: 'automatic',
  });

  // 统一 + 新建菜单分段：上段场景/分组，下段右栏扩展类型
  const merged = buildLeftNewMenuItems({
    onCreateScene: () => {},
    onCreateCategory: () => {},
    paneItems: [{ id: 'browser', kind: 'browser', label: '内置浏览器', icon: 'Globe' }],
  });
  assert.deepEqual(merged.map(item => item.id ?? item.type), ['create-scene', 'create-category', 'divider', 'open-pane:browser']);

  // topSlot 空时不渲染、不占高度
  const emptyTopSlot = createLeftTopSlotRegistry();
  const withoutSlotHtml = renderToStaticMarkup(React.createElement(WorkspaceLeftNav, {
    title: '演示项目',
    leftTopSlotRegistry: emptyTopSlot,
    onCreateScene: () => {},
  }, React.createElement('div', null, '场景')));
  assert.doesNotMatch(withoutSlotHtml, /data-slot="left-top"/);

  // topSlot 挂载后在展开态与 48px 窄条态均正确透传 collapsed
  const withTopSlot = createLeftTopSlotRegistry([
    { id: 'quick-ai', render: ({ collapsed }) => React.createElement('span', { 'data-top-slot-collapsed': String(collapsed) }, 'AI') },
  ]);
  const railSlotHtml = renderToStaticMarkup(React.createElement(WorkspaceLeftNav, {
    title: '演示项目',
    collapsed: true,
    leftTopSlotRegistry: withTopSlot,
    onCreateScene: () => {},
  }, React.createElement('div', null, '场景')));
  assert.match(railSlotHtml, /data-slot="left-top"/);
  assert.match(railSlotHtml, /data-top-slot-collapsed="true"/);

  // 公网评审模式：隐藏 + 新建、topSlot、主题与全局设置等本地工具，仅保留场景列表
  const publicHtml = renderToStaticMarkup(React.createElement(WorkspaceLeftNav, {
    title: '评审项目',
    isPublicReview: true,
    leftTopSlotRegistry: withTopSlot,
    onCreateScene: () => {},
    serviceLogin: React.createElement('button', { type: 'button', 'data-testid': 'service-login-btn' }, '登录'),
    globalSettings: React.createElement('button', { type: 'button', 'data-testid': 'settings-btn' }, '设置'),
  }, React.createElement('div', { 'data-testid': 'scene-list' }, '场景列表')));
  assert.match(publicHtml, /data-testid="scene-list"/);
  assert.doesNotMatch(publicHtml, /data-testid="left-nav-new-btn"/);
  assert.doesNotMatch(publicHtml, /data-slot="left-top"/);
  assert.doesNotMatch(publicHtml, /data-testid="service-login-btn"/);
  assert.doesNotMatch(publicHtml, /data-testid="settings-btn"/);
  assert.doesNotMatch(publicHtml, /workspace-theme-toggle/);
});

test('[业务] 左侧菜单视觉大减法：无分组直接平铺不套「场景」折叠壳，有分组用极简箭头，无竖线/短线/SVG 分支（#244）', async () => {
  const stubDndPlugin = {
    name: 'stub-dnd-kit',
    setup(build) {
      build.onResolve({ filter: /^@dnd-kit\// }, args => ({ path: args.path, namespace: 'dnd-stub' }));
      build.onLoad({ filter: /.*/, namespace: 'dnd-stub' }, () => ({
        contents: `
          export const DndContext = ({ children }) => children;
          export const DragOverlay = () => null;
          export const MeasuringStrategy = { Always: 'always' };
          export const MouseSensor = {};
          export const TouchSensor = {};
          export const pointerWithin = () => [];
          export const rectIntersection = () => [];
          export const useDroppable = () => ({ setNodeRef: () => {} });
          export const useSensor = () => ({});
          export const useSensors = () => [];
          export const SortableContext = ({ children }) => children;
          export const useSortable = () => ({ isDragging: false, setNodeRef: () => {}, listeners: {} });
          export const verticalListSortingStrategy = () => null;
        `,
        loader: 'js',
      }));
    },
  };
  const built = await buildAndStop({
    absWorkingDir: canvasRoot,
    entryPoints: ['src/workspace/scene-nav.jsx'],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'node',
    jsx: 'automatic',
    plugins: [stubDndPlugin, createNodeBundlePlugin({ shimReactDom: true })],
    loader: { '.jsx': 'jsx', '.css': 'empty', '.svg': 'dataurl' },
  });
  const { Scenes } = await import(`data:text/javascript;base64,${Buffer.from(built.outputFiles[0].text, 'utf8').toString('base64')}`);
  const flatHtml = renderToStaticMarkup(React.createElement(Scenes, {
    scope: 'test-flat',
    groups: [{ id: 'flat', title: null, flat: true, items: [{ id: 's1', title: '首页', group: 'flow' }, { id: 's2', title: '详情', group: 'flow' }] }],
    current: { id: 's1' },
    onSwitch: () => {},
  }));
  assert.match(flatHtml, /data-flat="true"/, '无分组时应直接平铺');
  assert.doesNotMatch(flatHtml, /bm-section-head/, '无分组时不得套一级折叠头');
  assert.doesNotMatch(flatHtml, /bm-marker/, '不得渲染纵向滑动激活短竖线');
  assert.doesNotMatch(flatHtml, /bm-svg|bm-path-base|bm-path-active/, '不得渲染 SVG 树干/分支连线');
  assert.match(flatHtml, /首页/);
  assert.match(flatHtml, /详情/);

  const groupedHtml = renderToStaticMarkup(React.createElement(Scenes, {
    scope: 'test-grouped',
    groups: [
      { id: 'category:核心', title: '核心', flat: false, items: [{ id: 's1', title: '首页', group: 'flow' }] },
      { id: 'category:设置', title: '设置', flat: false, items: [{ id: 's2', title: '偏好', group: 'flow' }] },
    ],
    current: { id: 's1' },
    onSwitch: () => {},
  }));
  assert.match(groupedHtml, /bm-section-head/, '有分组时渲染极简折叠头');
  assert.match(groupedHtml, /data-glyph="ChevronRight"/, '分组头使用极简箭头');
  assert.doesNotMatch(groupedHtml, /bm-marker/);
  assert.doesNotMatch(groupedHtml, /bm-svg|bm-path-base|bm-path-active/);
});
