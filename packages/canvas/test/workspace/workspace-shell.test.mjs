import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { buildAndStop, canvasRoot, loadBundledModule } from '../helpers/esbuild-test-helper.mjs';
import {
  createLeftTopSlotRegistry,
  createNewMenuRegistry,
  createRightPaneRegistry,
  createSlotRegistry,
  slotNames,
} from '../../src/workspace/workspace-registry.mjs';
import { createSceneModel, overviewId } from '../../src/workspace/scene-model.mjs';
import { visibleViewport } from '../../src/workspace/viewport-insets.mjs';

test('4 个声明式扩展挂载口：新建菜单、左栏 topSlot、右栏多标签面板与底部左右优先级状态槽（#244）', () => {
  const newMenu = createNewMenuRegistry();
  newMenu.register({ id: 'scene', section: 'primary', label: '新建场景', order: 1 });
  newMenu.register({ id: 'browser', section: 'pane', label: '内置浏览器', paneKind: 'browser', order: 2 });
  assert.deepEqual(newMenu.primaryItems().map(i => i.id), ['scene']);
  assert.deepEqual(newMenu.paneItems().map(i => i.id), ['browser']);
  assert.throws(() => newMenu.register({ id: 'scene', label: '重复' }), /重复/);

  const topSlot = createLeftTopSlotRegistry();
  assert.equal(topSlot.has(), false);
  topSlot.register({ id: 'ai-entry', order: 1, render: () => null });
  assert.equal(topSlot.has(), true);
  assert.throws(() => topSlot.register({ id: 'ai-entry', render: () => null }), /重复/);

  const rightPanes = createRightPaneRegistry();
  rightPanes.register({ kind: 'inspector', label: '属性', singleton: true, addable: false, render: () => null });
  rightPanes.register({ kind: 'browser', label: '网页', singleton: false, addable: true, render: () => null });
  assert.deepEqual(rightPanes.addable().map(t => t.kind), ['browser']);
  assert.throws(() => rightPanes.register({ kind: 'browser', label: '重复', render: () => null }), /重复/);
});

test('底部通栏状态槽仅保留 status-left / status-right 两段并按优先级排序', () => {
  assert.deepEqual([...slotNames], ['status-left', 'status-right']);
  const empty = createSlotRegistry();
  for (const slot of slotNames) assert.deepEqual(empty.entries(slot), []);
  const low = { slot: 'status-right', id: 'low', priority: -1, render: () => '低优' };
  const high = { slot: 'status-right', id: 'high', priority: 10, render: () => '高优' };
  const registry = createSlotRegistry([low, high, { slot: 'status-left', id: 'conn', render: () => '连接' }]);
  assert.deepEqual(registry.entries('status-right').map(([id]) => id), ['high', 'low']);
  assert.equal(registry.has('status-left'), true);
  assert.throws(() => createSlotRegistry([low, low]), /重复/);
  assert.throws(() => createSlotRegistry([{ slot: 'status-agents', id: 'x', render: () => null }]), /无效/);
});

test('视口结合四边多个浮层，忽略零面积和视口外元素，且顺序无关', () => {
  const rect = (left, top, right, bottom) => ({ left, top, right, bottom });
  const plane = rect(0, 0, 1200, 800);
  const screen = rect(0, 5, 1150, 780);
  const obstacles = [
    { edge: 'left', rect: rect(12, 60, 270, 730) },
    { edge: 'top', rect: rect(490, 10, 690, 56) },
    { edge: 'right', rect: rect(1070, 200, 1120, 500) },
    { edge: 'right', rect: rect(810, 66, 1058, 720) },
    { edge: 'right', rect: rect(700, 80, 700, 700) },
    { edge: 'bottom', rect: rect(900, 750, 1130, 785) },
    { edge: 'bottom', rect: rect(0, 805, 1150, 825) },
  ];
  const expected = rect(270, 56, 810, 750);
  assert.deepEqual(visibleViewport(plane, obstacles, screen), expected);
  assert.deepEqual(visibleViewport(plane, obstacles.reverse(), screen), expected);
  assert.deepEqual(visibleViewport(plane, [], screen), screen);
});

test('场景导航模型移除全部场景与硬编码三分类，纯画布 Section 不污染左侧场景菜单', async () => {
  const empty = createSceneModel({ groups: [], pages: [], scenes: [] }, {}, {});
  assert.equal(empty.navigation.some(group => group.id === overviewId), false);
  assert.deepEqual(empty.navigation, []);

  // 单类或未显式分类时直接一级平铺，不强行包裹「场景分组」折叠头
  const single = createSceneModel({
    groups: [
      { id: 'checkout', kind: 'flow', title: '结账流程' },
      { id: 'canvas-sec', kind: 'section', title: '画布分组 1' },
    ],
    pages: [],
    scenes: [{ id: 'cart', parent: 'checkout', title: '购物车', device: 'iphone' }],
  }, {}, { iphone: { w: 390, h: 844 } });
  assert.equal(single.navigation.some(group => group.id === overviewId), false);
  assert.equal(single.navigation.length, 1);
  assert.equal(single.navigation[0].flat, true);
  assert.equal(single.navigation[0].title, null);
  assert.deepEqual(single.navigation.flatMap(group => group.items), [
    { id: 'checkout', title: '结账流程', group: 'flow', navIcon: undefined },
  ]);
  // 纯画布 Section 仍作为画布容器存在，但不进入左侧导航
  assert.equal(single.sections.has('canvas-sec'), true);

  // 存在多个显式分类时才按分类折叠展示（兼容旧项目 flow/state 与自定义 category）
  const multi = createSceneModel({
    groups: [
      { id: 'checkout', kind: 'flow', title: '结账流程' },
      { id: 'errors', kind: 'state', title: '异常状态' },
      { id: 'misc', kind: 'free', title: '自由分组' },
      { id: 'canvas-sec', kind: 'section', title: '画布容器' },
    ],
    pages: [],
    scenes: [],
  }, {}, {});
  assert.deepEqual(multi.navigation.map(g => ({ id: g.id, title: g.title, flat: g.flat, ids: g.items.map(i => i.id) })), [
    { id: 'flow', title: '用户使用场景', flat: false, ids: ['checkout'] },
    { id: 'state', title: '交互状态展示', flat: false, ids: ['errors'] },
    { id: 'uncategorized', title: null, flat: true, ids: ['misc'] },
  ]);

  // 自定义分类同样按需折叠展示
  const customCats = createSceneModel({
    groups: [
      { id: 'g1', title: '首页', category: '前台页面' },
      { id: 'g2', title: '权限', category: '后台管理' },
    ],
    pages: [],
    scenes: [],
  }, {}, {});
  assert.deepEqual(customCats.navigation.map(g => ({ title: g.title, flat: g.flat, ids: g.items.map(i => i.id) })), [
    { title: '前台页面', flat: false, ids: ['g1'] },
    { title: '后台管理', flat: false, ids: ['g2'] },
  ]);

  const sceneNavBuilt = await buildAndStop({
    absWorkingDir: canvasRoot,
    entryPoints: ['src/workspace/scene-nav.jsx'],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'node',
    charset: 'utf8',
    jsx: 'automatic',
    plugins: [{
      name: 'stub-dnd-kit',
      setup(b) {
        b.onResolve({ filter: /^@dnd-kit\// }, args => ({ path: args.path, namespace: 'stub-dnd' }));
        b.onLoad({ filter: /.*/, namespace: 'stub-dnd' }, () => ({
          loader: 'js',
          contents: `
            export const DndContext = ({ children }) => children;
            export const DragOverlay = () => null;
            export const PointerSensor = class {};
            export const MouseSensor = class {};
            export const TouchSensor = class {};
            export const KeyboardSensor = class {};
            export const MeasuringStrategy = { Always: 'always' };
            export const pointerWithin = () => [];
            export const rectIntersection = () => [];
            export const useSensor = () => ({});
            export const useSensors = () => [];
            export const closestCenter = () => null;
            export const SortableContext = ({ children }) => children;
            export const verticalListSortingStrategy = {};
            export const sortableKeyboardCoordinates = () => ({ x: 0, y: 0 });
            export const useSortable = () => ({ attributes: {}, listeners: {}, setNodeRef() {}, transform: null, transition: undefined, isDragging: false });
            export const useDroppable = () => ({ setNodeRef() {}, isOver: false });
            export const useDraggable = () => ({ attributes: {}, listeners: {}, setNodeRef() {}, transform: null, isDragging: false });
          `,
        }));
        b.onResolve({ filter: /^(react|react-dom|react-dom\/.*|lucide|lucide-react|morphicons)(\/|$)/ }, args => ({
          path: import.meta.resolve(args.path),
          external: true,
        }));
      },
    }],
    loader: { '.jsx': 'jsx', '.css': 'empty', '.svg': 'dataurl' },
  });
  const { Scenes } = await import(`data:text/javascript;base64,${Buffer.from(sceneNavBuilt.outputFiles[0].text, 'utf8').toString('base64')}`);
  const sceneNavHtml = renderToStaticMarkup(React.createElement(Scenes, {
    scope: 'nav-test',
    groups: single.navigation,
    current: { id: 'checkout', title: '结账流程' },
    onSwitch: () => {},
  }));
  const { GroupProperties } = await loadBundledModule('src/board/group-properties.jsx', { shimReactDom: true, jsx: 'automatic' });
  assert.equal(sceneNavHtml.includes('全部场景'), false, '左侧场景菜单必须彻底移除全部场景入口（#160 返修）');
  assert.equal(sceneNavHtml.includes('scene-nav-overview-item'), false);

  const groupPropsHtml = renderToStaticMarkup(React.createElement(GroupProperties, {
    id: 'g1',
    data: { canvas: { groups: [{ id: 'g1', title: '分组', kind: 'flow' }] } },
    history: { pending: false, updateGroup: async () => ({ ok: true }) },
  }));
  assert.equal(groupPropsHtml.includes('交互状态展示'), false, 'Section 属性面板必须移除 kind 类型下拉框');
  assert.equal(groupPropsHtml.includes('kindOptions'), false);
});

test('[业务] workspace.css：自由文本段落与行内代码继承外层字号而不被主题 :where(p) 锁死 14px（#200）', () => {
  const repoRoot = fileURLToPath(new URL('../../../..', import.meta.url));
  const css = readFileSync(path.join(repoRoot, 'packages/canvas/src/workspace.css'), 'utf8');
  const tokens = readFileSync(path.join(repoRoot, 'packages/canvas/src/tokens.css'), 'utf8');
  assert.match(css, /\.canvas-free-text-body p\s*\{[^}]*font-size:\s*inherit;[^}]*line-height:\s*inherit;[^}]*color:\s*inherit;/s);
  assert.match(css, /\.canvas-free-text-body small\s*\{[^}]*font-size:\s*var\(--free-text-small-size\);[^}]*line-height:\s*inherit;/s);
  assert.match(css, /\.canvas-free-text-body pre\s*\{[^}]*font-size:\s*var\(--free-text-pre-size\);/s);
  assert.match(css, /\.canvas-free-text-body pre code\s*\{[^}]*font-size:\s*var\(--free-text-h5-size\);/s);
  assert.match(tokens, /--free-text-small-size:\s*0\.85em;/);
  assert.match(tokens, /--free-text-pre-size:\s*0\.88em;/);
  assert.match(tokens, /--free-text-h5-size:\s*1em;/);
});

test('插件图标、画布 Favicon 与右上角浏览器入口按钮配置完整', () => {
  const repoRoot = fileURLToPath(new URL('../../../..', import.meta.url));
  const plugin = JSON.parse(readFileSync(path.join(repoRoot, 'orca-plugin.json'), 'utf8'));
  assert.equal(plugin.icon, 'assets/icon-512.png');
  assert.ok(existsSync(path.join(repoRoot, plugin.icon)));

  const html = readFileSync(path.join(repoRoot, 'packages/canvas/index.html'), 'utf8');
  for (const href of ['/ui/favicon.svg', '/ui/icon-192.png', '/ui/apple-touch-icon.png']) {
    assert.ok(html.includes(href), href);
    assert.ok(existsSync(path.join(repoRoot, 'packages/canvas/assets', path.basename(href))));
  }
});

test('左侧导航移除旧钉住按钮、右检查器保留钉住吸进右侧分栏，且画板标题去底色右对齐', async () => {
  const repoRoot = fileURLToPath(new URL('../../../..', import.meta.url));
  const { WorkspaceLeftNav } = await loadBundledModule('src/workspace/workspace-left-nav.jsx', { shimReactDom: true, jsx: 'automatic' });
  const { BoardProperties } = await loadBundledModule('src/board/board-properties.jsx', { shimReactDom: true, jsx: 'automatic' });
  const shellCss = readFileSync(path.join(repoRoot, 'packages/canvas/src/ui/shell.css'), 'utf8');
  const workspaceCss = readFileSync(path.join(repoRoot, 'packages/canvas/src/workspace.css'), 'utf8');

  const leftNavHtml = renderToStaticMarkup(React.createElement(WorkspaceLeftNav, { title: '项目', collapsed: false }));
  assert.equal(leftNavHtml.includes('data-glyph="PinOff"'), false, '左侧导航应移除 Pin/PinOff 按钮');
  assert.equal(leftNavHtml.includes('data-glyph="Pin"'), false, '左侧导航应移除 Pin 按钮');
  assert.equal(leftNavHtml.includes('PanelLeftClose'), false);
  assert.equal(leftNavHtml.includes('PanelLeftOpen'), false);

  // 无法无头渲染的 workspace.jsx / flow-adapter.jsx 结构回归诚实保留在 sourceReadTests 交由 Wave 5 清理
  const workspace = readFileSync(path.join(repoRoot, 'packages/canvas/src/workspace.jsx'), 'utf8');
  const flowAdapter = readFileSync(path.join(repoRoot, 'packages/canvas/src/flow/flow-adapter.jsx'), 'utf8');
  assert.ok(workspace.includes("inspectorPinned ? 'PinOff' : 'Pin'"), '右侧检查器仍保留钉住按钮');
  assert.ok(shellCss.includes('.ui-panel-actions :is(.ui-tool-button, .ui-icon-button):not([aria-pressed="true"])'));
  assert.ok(shellCss.includes('.ui-panel-actions :is(.ui-tool-button, .ui-icon-button)[aria-pressed="true"]'));

  assert.ok(flowAdapter.includes('board-title-info'));
  assert.ok(flowAdapter.indexOf('board-title-info') < flowAdapter.indexOf('board-title-back'), '画板信息按钮应位于返回上一页按钮上方');
  assert.ok(flowAdapter.includes('selectedSet.size < 2'));
  assert.ok(flowAdapter.includes('board-title-actions'));
  assert.ok(flowAdapter.indexOf('board-surface-wrap') < flowAdapter.indexOf('board-title-actions'), '画板操作区应位于 .board-surface-wrap 右上外侧而非标题行内');
  assert.equal(flowAdapter.includes('board-title-back-placeholder'), false);
  assert.equal(flowAdapter.includes('board-subtitle'), false);
  assert.equal(flowAdapter.includes('board-detail'), false);
  assert.match(workspaceCss, /\.board-heading\s*\{[^}]*padding-block-end:\s*var\(--spacing-sm\)/);
  assert.match(workspaceCss, /\.board-heading\s*\{[^}]*background:\s*transparent/);
  assert.match(workspaceCss, /\.board-title-row\s*\{[^}]*justify-content:\s*space-between/);
  assert.match(workspaceCss, /\.board-title-actions\s*\{[^}]*inset:\s*0 auto auto 100%/);
  assert.match(workspaceCss, /\.board-title-actions\s*\{[^}]*flex-direction:\s*column/);
  assert.match(workspaceCss, /\.board-title-actions\s*\{[^}]*zoom:\s*calc\(var\(--board-title-scale,\s*1\)\s*\/\s*var\(--miyoo-camera-zoom,\s*1\)\)/);
  assert.match(workspaceCss, /\.section-title-capsule\s*\{[^}]*block-size:\s*var\(--field-height\)/);
  assert.match(workspaceCss, /\.section-title-capsule\s*\{[^}]*border:\s*0/);
  assert.match(workspaceCss, /\.section-title-capsule\s*\{[^}]*background:\s*transparent/);
  assert.equal(shellCss.includes('.section-title-capsule'), false, 'Section 标题不应残留胶囊圆角与阴影');

  const boardPropsHtml = renderToStaticMarkup(React.createElement(BoardProperties, {
    id: 's1',
    data: { canvas: { scenes: [{ id: 's1', title: '首页', device: 'phone' }], defaults: {} }, devices: {}, etags: { canvas: 'e1' } },
    boards: new Map([['s1', { id: 's1', w: 390, h: 844, device: { orientation: 'portrait', isPc: false, orientationLocked: false } }]]),
    history: { pending: false, save: async () => ({ ok: true }), saveDefaults: async () => ({ ok: true }), report: () => {} },
  }));
  assert.equal(boardPropsHtml.includes('>连线<'), false);
  assert.equal(boardPropsHtml.includes('SizeDialog'), false);
});

test('新建场景按钮提示与左侧场景菜单项保持精简', async () => {
  const { buildLeftNewMenuItems } = await loadBundledModule('src/workspace/workspace-left-nav.jsx', { shimReactDom: true, jsx: 'automatic' });
  const leftItems = buildLeftNewMenuItems({ onCreateScene: () => {}, onCreateCategory: () => {} });
  assert.deepEqual(leftItems.map(item => item.label), ['新建场景', '新建分组']);

  const sceneNavBuilt = await buildAndStop({
    absWorkingDir: canvasRoot,
    entryPoints: ['src/workspace/scene-nav.jsx'],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'node',
    charset: 'utf8',
    jsx: 'automatic',
    plugins: [{
      name: 'stub-dnd-kit',
      setup(b) {
        b.onResolve({ filter: /^@dnd-kit\// }, args => ({ path: args.path, namespace: 'stub-dnd' }));
        b.onLoad({ filter: /.*/, namespace: 'stub-dnd' }, () => ({
          loader: 'js',
          contents: `
            export const DndContext = ({ children }) => children;
            export const DragOverlay = () => null;
            export const PointerSensor = class {};
            export const MouseSensor = class {};
            export const TouchSensor = class {};
            export const KeyboardSensor = class {};
            export const MeasuringStrategy = { Always: 'always' };
            export const pointerWithin = () => [];
            export const rectIntersection = () => [];
            export const useSensor = () => ({});
            export const useSensors = () => [];
            export const closestCenter = () => null;
            export const SortableContext = ({ children }) => children;
            export const verticalListSortingStrategy = {};
            export const sortableKeyboardCoordinates = () => ({ x: 0, y: 0 });
            export const useSortable = () => ({ attributes: {}, listeners: {}, setNodeRef() {}, transform: null, transition: undefined, isDragging: false });
            export const useDroppable = () => ({ setNodeRef() {}, isOver: false });
            export const useDraggable = () => ({ attributes: {}, listeners: {}, setNodeRef() {}, transform: null, isDragging: false });
          `,
        }));
        b.onResolve({ filter: /^(react|react-dom|react-dom\/.*|lucide|lucide-react|morphicons)(\/|$)/ }, args => ({
          path: import.meta.resolve(args.path),
          external: true,
        }));
      },
    }],
    loader: { '.jsx': 'jsx', '.css': 'empty', '.svg': 'dataurl' },
  });
  const { SceneEntry } = await import(`data:text/javascript;base64,${Buffer.from(sceneNavBuilt.outputFiles[0].text, 'utf8').toString('base64')}`);
  const { findElements, mountHook } = await import('../helpers/react-hook-harness.mjs');
  const entryHook = mountHook(SceneEntry, [{
    scene: { id: 's1', title: '首页', group: 'flow' },
    selected: true,
    onSwitch: () => {},
    onRenameGroup: () => {},
    onDeleteGroup: () => {},
  }]);
  const menus = findElements(entryHook.result, el => Array.isArray(el?.props?.items) && el.props.items.some(i => i?.id === 'scene-delete'));
  const menuLabels = menus.flatMap(m => m.props.items.map(i => i?.label));
  assert.ok(menuLabels.includes('删除场景'));
  assert.equal(menuLabels.includes('解散分组'), false, '左侧场景条目右键菜单不应再含解散分组');
  entryHook.unmount();

  const workspaceSource = readFileSync(path.join(canvasRoot, 'src/workspace.jsx'), 'utf8');
  assert.equal(workspaceSource.includes('LayoutExternalBanner'), false, '工作台不应再渲染外部改动提示条');
});

test('毛玻璃首帧直出与全局 .ui-glass 复用、右侧工具栏 hover 柔光调优', async () => {
  const srcRoot = path.join(canvasRoot, 'src');
  const motionCss = readFileSync(path.join(srcRoot, 'ui/motion/motion.css'), 'utf8');
  const shellCss = readFileSync(path.join(srcRoot, 'ui/shell.css'), 'utf8');
  const agentCss = readFileSync(path.join(srcRoot, 'ui/agent-presence.css'), 'utf8');
  const tokensCss = readFileSync(path.join(srcRoot, 'tokens.css'), 'utf8');
  const primitivesCss = readFileSync(path.join(srcRoot, 'ui/primitives.css'), 'utf8');

  // 1) [popover] 外壳与 Presence 外层透传 opacity: 1 并禁掉 Astryx layerAnimations @keyframes，避免阻断子层 backdrop-filter
  assert.match(motionCss, /:is\(\[popover\], dialog\.ui-dialog, dialog\.ui-drawer\)\s*\{[^}]*animation:\s*none;/);
  assert.match(motionCss, /\[popover\]:has\(> :is\(\.astryx-popover, \.astryx-context-menu, \.astryx-dropdown-menu, \[role="tooltip"\]\)\)\s*\{\s*opacity:\s*1;\s*transform:\s*none;\s*animation:\s*none;/);
  assert.match(motionCss, /\[popover\]:popover-open:has\(> :is\(\.astryx-popover, \.astryx-context-menu, \.astryx-dropdown-menu, \[role="tooltip"\]\)\)\s*\{\s*opacity:\s*1;\s*transform:\s*none;\s*animation:\s*none;/);
  assert.match(motionCss, /:is\(\.change-sheet-popover-layer, \.agent-picker-popover-layer\)\[data-motion-presence\]/);
  assert.match(motionCss, /\.agent-picker-popover-layer > \.agent-picker-popover/);
  assert.match(shellCss, /\.ui-glass[\s\S]*?:is\(dialog, \.astryx-popover, \.astryx-context-menu, \[popover\] > \.astryx-dropdown-menu, \[role="tooltip"\]\):not\(\[hidden\]\)[\s\S]*?-webkit-backdrop-filter:\s*var\(--glass-filter\);[\s\S]*?backdrop-filter:\s*var\(--glass-filter\);[\s\S]*?isolation:\s*isolate;/);
  assert.match(shellCss, /\.ui-dialog, \.ui-drawer\s*\{[^}]*border-radius:\s*var\(--rounded-panel\);/);
  assert.match(shellCss, /\.astryx-popover, \.astryx-context-menu, \[popover\] > \.astryx-dropdown-menu\s*\{[^}]*border-radius:\s*var\(--rounded-lg\);/);

  // 2) Agent 选择面板与浮层直接复用全局 .ui-glass，不私自覆写边框/底色/阴影
  const { AgentPickerPopover } = await loadBundledModule('src/agents/agent-picker-popover.jsx', { shimReactDom: true, jsx: 'automatic' });
  const { AgentAvatarStack } = await loadBundledModule('src/agents/agent-status-pill.jsx', { shimReactDom: true, jsx: 'automatic' });
  const { findElements, mountHook } = await import('../helpers/react-hook-harness.mjs');
  const savedDoc = globalThis.document;
  globalThis.document = { body: {} };
  try {
    const pickerHook = mountHook(AgentPickerPopover, [{ open: true, view: 'sessions', agents: [], onClose: () => {} }]);
    const glassPopover = findElements(pickerHook.result, el => typeof el?.props?.className === 'string' && el.props.className.includes('agent-picker-popover') && el.props.className.includes('ui-glass'));
    assert.ok(glassPopover.length >= 1, 'AgentPickerPopover 应复用全局 .ui-glass');
    pickerHook.unmount();

    const stackHook = mountHook(AgentAvatarStack, [{
      agents: [
        { agentId: 'a1', name: 'Claude' },
        { agentId: 'a2', name: 'Codex' },
        { agentId: 'a3', name: 'Gemini' },
      ],
      maxVisible: 1,
      interactive: true,
    }]);
    const avatarGlass = findElements(stackHook.result, el => typeof el?.props?.className === 'string' && el.props.className.includes('agent-avatar-popover') && el.props.className.includes('ui-glass'));
    assert.ok(avatarGlass.length >= 1, 'AgentAvatarStack 溢出菜单应复用全局 .ui-glass');
    stackHook.unmount();
  } finally {
    globalThis.document = savedDoc;
  }

  const pickerRule = agentCss.match(/\.agent-picker-popover(?:,\s*\.agent-picker-popover\.ui-glass)?\s*\{([^}]*)\}/)?.[1] ?? '';
  assert.ok(pickerRule, '应存在 .agent-picker-popover 规则');
  assert.match(pickerRule, /border-radius:\s*var\(--rounded-panel\);/);
  assert.doesNotMatch(pickerRule, /\b(border|background|background-color|box-shadow)\s*:/);

  const avatarPopoverRule = agentCss.match(/\.agent-avatar-popover\s*\{([^}]*)\}/)?.[1] ?? '';
  assert.ok(avatarPopoverRule, '应存在 .agent-avatar-popover 规则');
  assert.doesNotMatch(avatarPopoverRule, /\b(border|background|background-color|box-shadow)\s*:/);

  const pickerFooterRule = agentCss.match(/\.agent-picker-footer\s*\{([^}]*)\}/)?.[1] ?? '';
  assert.match(pickerFooterRule, /background:\s*transparent;/);
  assert.doesNotMatch(pickerFooterRule, /--glass-surface-opaque/);

  // 3) 右侧工具栏 hover 柔光玻璃：blur(32px) 且去除噪点折射滤镜
  assert.match(tokensCss, /--liquid-glass-filter:\s*blur\(32px\)\s+saturate\(1\.75\);/);
  assert.doesNotMatch(tokensCss, /url\(#miyoo-liquid-glass\)/);
  assert.doesNotMatch(primitivesCss, /--liquid-glass-filter-refract/);
  assert.match(primitivesCss, /\.workspace \.canvas-controls \.ui-tool-capsule:hover\s*\{[\s\S]*?backdrop-filter:\s*var\(--liquid-glass-filter\);/);

  // 4) 弹窗/抽屉毛玻璃与遮罩统一：全局设置彻底清删 ui/shell.css 私有全高抽屉样式，改由底座 SettingsSheet + AnchoredPanel 承载高不透明浮层与内容自适应高度
  assert.match(tokensCss, /--dialog-backdrop:\s*color-mix\(in srgb, var\(--colors-black\) 22%, transparent\);/);
  assert.match(shellCss, /:is\(dialog\.ui-dialog, dialog\.ui-drawer\)::backdrop\s*\{\s*background:\s*var\(--dialog-backdrop\);/);
  assert.doesNotMatch(shellCss, /dialog\.ui-drawer\.global-settings-drawer/);
  assert.doesNotMatch(motionCss, /dialog\.ui-drawer\.global-settings-drawer/);
  assert.doesNotMatch(shellCss, /\.global-settings-panel\s*\{/);
  assert.doesNotMatch(shellCss, /\.global-settings-overlay\s*\{/);
  assert.match(tokensCss, /:root\s*\{[\s\S]*?--glass-card-surface:\s*var\(--surface-card-bg\);[\s\S]*?--glass-card-border:\s*[^;]+;/);
  assert.match(tokensCss, /:root\[data-theme="dark"\]\s*\{[\s\S]*?--glass-card-surface:\s*var\(--surface-card-bg\);[\s\S]*?--glass-card-border:\s*[^;]+;/);
  assert.match(primitivesCss, /\.global-settings-section\s*\{[^}]*background:\s*transparent;/);
  assert.match(primitivesCss, /\.global-settings-section\s*\{[^}]*border:\s*0;/);
  assert.doesNotMatch(shellCss, /data-bento-slot="runtime"/);
  assert.doesNotMatch(shellCss, /\.global-settings-bento-card/);
  assert.match(shellCss, /\.desktop-panel \.ui-panel,[\s\S]*dialog\.ui-drawer \.ui-panel\s*\{[^}]*background-color:\s*transparent;/);

  // 5) 全局毛玻璃入场保持 opacity: 1 首帧直出（去掉 opacity 0→1 渐变，仅保留 transform 入场）
  assert.match(motionCss, /:is\(\[popover\]:popover-open, dialog\.ui-dialog\[open\], dialog\.ui-drawer\[open\]\)\s*\{[^}]*transition:\s*transform var\(--motion-base\) var\(--ease-out\);/);
  assert.match(motionCss, /\[popover\]:popover-open:has\(> :is\(\.astryx-popover, \.astryx-context-menu, \.astryx-dropdown-menu, \[role="tooltip"\]\)\) > :is\(\.astryx-popover, \.astryx-context-menu, \.astryx-dropdown-menu, \[role="tooltip"\]\)\s*\{[^}]*transition:\s*transform var\(--motion-base\) var\(--ease-out\);/);
  const { SettingsCategoryStage } = await loadBundledModule('src/ui/motion/settings-stack.jsx', { shimReactDom: true, jsx: 'automatic' });
  assert.equal(typeof SettingsCategoryStage, 'function');
  assert.match(motionCss, /@starting-style\s*\{[\s\S]*?:is\(\[popover\]:popover-open:not\(:has\(> :is\(\.astryx-popover, \.astryx-context-menu, \.astryx-dropdown-menu, \[role="tooltip"\]\)\)\)[\s\S]*?opacity:\s*1;\s*transform:\s*var\(--motion-from\);/);

  // 6) 底部通栏状态条左右段安全间距 >= 16px (--spacing-lg)
  const workspaceCss = readFileSync(path.join(srcRoot, 'workspace.css'), 'utf8');
  assert.match(workspaceCss, /\.workspace-statusbar\s*\{[^}]*gap:\s*var\(--spacing-lg\);/);
});

test('场景切换采用原地 96%→100% 微缩放入场（180ms ease-out），不继承旧场景坐标且连切不衰减缩放', async () => {
  const {
    SCENE_ENTRY_SCALE,
    SCENE_FIT_CEILING,
    applySceneSwitchCamera,
    resolveSceneMountCamera,
    sceneEntryCamera,
  } = await import('../../src/canvas/camera-session.mjs');

  assert.equal(SCENE_ENTRY_SCALE, 0.96);
  assert.equal(SCENE_FIT_CEILING, 0.9);

  // 含左右侧栏不对称遮挡的可视视口下，从 t=0 到 t=1 任意插值帧视口中心对应的世界坐标均恒定不漂移
  const local = { left: 248, right: 1120, top: 48, bottom: 860 };
  const centerX = (local.left + local.right) / 2;
  const centerY = (local.top + local.bottom) / 2;
  const clamp = z => Math.min(5, Math.max(0.02, z));

  for (const target of [
    { x: -180, y: -64, s: 0.85 },
    { x: -420, y: 3600, s: 0.42 },
    { x: 1280, y: -1950, s: 1.25 },
  ]) {
    const entry = sceneEntryCamera(target, local, clamp);
    assert.ok(Math.abs(entry.s - target.s * 0.96) < 1e-9);
    const targetWorldCenterX = target.x + centerX / target.s;
    const targetWorldCenterY = target.y + centerY / target.s;

    for (const t of [0, 0.2, 0.5, 0.8, 1]) {
      const s = entry.s + (target.s - entry.s) * t;
      const x = (entry.x * entry.s * (1 - t) + target.x * target.s * t) / s;
      const y = (entry.y * entry.s * (1 - t) + target.y * target.s * t) / s;
      const screenX = (targetWorldCenterX - x) * s;
      const screenY = (targetWorldCenterY - y) * s;
      assert.ok(Math.abs(screenX - centerX) < 1e-7, `t=${t} 横向中心不应漂移`);
      assert.ok(Math.abs(screenY - centerY) < 1e-7, `t=${t} 纵向中心不应漂移`);
    }
  }

  // 最小缩放边界钳制安全，不产生 NaN 或反向偏移
  const minClamped = sceneEntryCamera({ x: 100, y: 200, s: 0.02 }, local, clamp);
  assert.deepEqual(minClamped, { x: 100, y: 200, s: 0.02 });

  // 行为验证：resolveSceneMountCamera 首帧直接以 96% 起点挂载，applySceneSwitchCamera 以 base + ease-out 动画切换并标记 sceneEntering
  const savedDoc = globalThis.document;
  const savedRaf = globalThis.requestAnimationFrame;
  const savedGetComputed = globalThis.getComputedStyle;
  const savedInnerW = globalThis.innerWidth;
  const savedInnerH = globalThis.innerHeight;
  const slotEl = {
    closest: () => null,
    getBoundingClientRect: () => ({ left: 0, top: 0, right: 1000, bottom: 800, width: 1000, height: 800 }),
  };
  globalThis.document = {
    getElementById: id => (id === 'workspace-panel-canvas' ? slotEl : null),
    querySelector: () => null,
  };
  globalThis.getComputedStyle = () => ({ visibility: 'visible' });
  globalThis.requestAnimationFrame = cb => { cb(); return 1; };
  globalThis.innerWidth = 1000;
  globalThis.innerHeight = 800;
  try {
    const sampleScene = { id: 's2', boards: [{ x: 100, y: 100, w: 400, h: 600 }], captions: [] };
    const mountCam = resolveSceneMountCamera({
      enteringScene: true,
      destination: { x: 0, y: 0, s: 1 },
      scene: sampleScene,
      boardFocus: null,
      reduced: false,
      clamp,
    });
    const fullMountCam = resolveSceneMountCamera({
      enteringScene: true,
      destination: { x: 0, y: 0, s: 1 },
      scene: sampleScene,
      boardFocus: null,
      reduced: true,
      clamp,
    });
    assert.ok(Math.abs(mountCam.s - fullMountCam.s * SCENE_ENTRY_SCALE) < 1e-6, '进入场景首帧应以 96% 缩放起点挂载');

    const animCalls = [];
    const sceneEnteringRef = { current: false };
    const saved = [];
    applySceneSwitchCamera({
      scene: sampleScene,
      plane: slotEl,
      enteringScene: true,
      boardFocus: null,
      reduced: false,
      clamp,
      adapter: { setViewport: () => {}, setCamera: () => {} },
      animateCamera: (_adapter, _target, _frameRef, _plane, onDone, opts) => {
        animCalls.push({ enteringDuringAnim: sceneEnteringRef.current, opts });
        onDone?.();
      },
      frameRef: { current: 0 },
      behaviorRef: { current: null },
      fitCeilingRef: { current: SCENE_FIT_CEILING },
      sceneEnteringRef,
      cameraSession: { view: () => null, update: (id, vp) => saved.push({ id, vp }) },
    });
    assert.equal(animCalls.length, 1);
    assert.equal(animCalls[0].enteringDuringAnim, true);
    assert.deepEqual(animCalls[0].opts, { pace: 'base', ease: 'ease-out' });
    assert.equal(sceneEnteringRef.current, false, '入场动画结束后应复位 sceneEntering 标志');
    assert.equal(saved.length, 1);
    assert.equal(saved[0].id, 's2');
  } finally {
    globalThis.document = savedDoc;
    globalThis.requestAnimationFrame = savedRaf;
    globalThis.getComputedStyle = savedGetComputed;
    globalThis.innerWidth = savedInnerW;
    globalThis.innerHeight = savedInnerH;
  }
});

test('branched-menu：左侧场景菜单层级字号、字重、箭头色与 shell-side-nav 两条纵线对齐 → 符合定稿规则', () => {
  const css = readFileSync(path.join(canvasRoot, 'src/ui/branched-menu.css'), 'utf8');
  const workspaceCss = readFileSync(path.join(canvasRoot, 'src/workspace.css'), 'utf8');
  // 1) 分组标题采用极简 label 字阶，顶部面板标题不动
  assert.match(css, /\.workspace-scene-heading \.ui-panel-title\s*\{[^}]*font:\s*var\(--typography-title\);/);
  assert.match(css, /\.bm-section-head\s*\{[^}]*font:\s*var\(--typography-label\);/);
  // 2) 场景行默认一级文本色，字号走 --typography-body 语义令牌，选中态走 --font-weight-medium
  assert.match(css, /\.bm-item-row\s*\{[^}]*color:\s*var\(--bm-ink\);/);
  assert.match(css, /\.bm-item-row\[data-active="true"\]\s*\{[^}]*font-weight:\s*var\(--font-weight-medium\);/);
  assert.match(css, /\.bm-drag-overlay\s*\{[^}]*font:\s*var\(--typography-body\);/);
  assert.match(css, /\.bm-item\s*\{[^}]*font:\s*var\(--typography-body\);/);
  // 3) 分组箭头弱化一级，悬停分组头微抬
  assert.match(css, /\.bm-chevron\s*\{[^}]*color:\s*var\(--colors-text-tertiary\);/);
  assert.match(css, /\.bm-section-head:hover \.bm-chevron\s*\{[^}]*color:\s*var\(--colors-text-secondary\);/);
  // 4) 两条严格纵线：一级分组头与 SideNavItem 同用 --spacing-2，二级场景行用 --spacing-2 + --spacing-6 直齐分组名，顶部标题无多余横向内边距
  assert.match(css, /\.bm-section-head\s*\{[^}]*padding:\s*0 var\(--spacing-2\);/);
  assert.match(css, /\.bm-section-head\s*\{[^}]*gap:\s*var\(--spacing-2\);/);
  assert.match(css, /\.bm-section-icon-slot\s*\{[^}]*inline-size:\s*16px;/);
  assert.match(css, /\.bm-item-row\s*\{[^}]*padding-inline-start:\s*calc\(var\(--spacing-2\) \+ var\(--spacing-6\)\);/);
  assert.match(css, /\.bm-body--flat \.bm-item-row,\s*\.bm-item-row--flat\s*\{[^}]*padding-inline:\s*var\(--spacing-2\);/);
  assert.match(workspaceCss, /\.workspace-left-header\s*\{[^}]*padding-inline:\s*0;/);
});

test('左侧栏项目图标：展开态与 48px 窄条态均渲染真实图片，无图标或加载失败时自动回退首字徽标（#244）', async () => {
  const { WorkspaceLeftNav, ProjectIconBadge } = await loadBundledModule('src/workspace/workspace-left-nav.jsx', {
    shimReactDom: true,
    jsx: 'automatic',
  });

  // 1) 展开态传入 url 项目图标：统一 24×24 圆角图（带 referrerPolicy="no-referrer"）
  const expandedWithUrl = renderToStaticMarkup(React.createElement(WorkspaceLeftNav, {
    title: '微购相册',
    projectIcon: { kind: 'url', url: 'https://example.com/logo.png', source: 'orca' },
    collapsed: false,
  }));
  assert.match(expandedWithUrl, /data-testid="left-nav-header"/);
  assert.match(expandedWithUrl, /class="workspace-left-project-anchor"/);
  assert.match(expandedWithUrl, /data-testid="left-nav-project-icon"/);
  assert.match(expandedWithUrl, /src="https:\/\/example\.com\/logo\.png"/);
  assert.match(expandedWithUrl, /referrerPolicy="no-referrer"/i);
  assert.doesNotMatch(expandedWithUrl, /data-testid="left-nav-project-badge"/);
  assert.match(expandedWithUrl, /class="workspace-left-header-title"[^>]*>微购相册<\/span>/);

  // 2) 48px 窄条收起态复用同一顶部结构与同一 24×24 头像节点，仅标记 data-collapsed 并折叠标题
  const railWithAsset = renderToStaticMarkup(React.createElement(WorkspaceLeftNav, {
    title: '微购相册',
    projectIcon: { kind: 'asset', url: '/shop/api/project-icon', source: 'canvas-asset' },
    collapsed: true,
  }));
  assert.match(railWithAsset, /class="workspace-left-header"[^>]*data-collapsed="true"/);
  assert.match(railWithAsset, /class="workspace-left-project-anchor"/);
  assert.match(railWithAsset, /data-testid="left-nav-project-icon"/);
  assert.doesNotMatch(railWithAsset, /workspace-left-header--rail/);
  assert.doesNotMatch(railWithAsset, /workspace-left-project-icon--rail/);
  assert.match(railWithAsset, /src="\/shop\/api\/project-icon"/);
  assert.match(railWithAsset, /class="workspace-left-header-title"[^>]*aria-hidden="true"[^>]*>微购相册<\/span>/);

  // 3) 无图标时展开态与窄条态均复用同一首字小方标
  const expandedFallback = renderToStaticMarkup(React.createElement(WorkspaceLeftNav, {
    title: '微购相册',
    projectIcon: null,
    collapsed: false,
  }));
  assert.match(expandedFallback, /data-testid="left-nav-project-badge"[^>]*>微<\/span>/);

  const railFallback = renderToStaticMarkup(React.createElement(WorkspaceLeftNav, {
    title: '微购相册',
    projectIcon: null,
    collapsed: true,
  }));
  assert.match(railFallback, /data-testid="left-nav-project-badge"[^>]*>微<\/span>/);
  assert.doesNotMatch(railFallback, /workspace-left-project-badge--rail/);

  // 4) emoji 图标支持
  const emojiMarkup = renderToStaticMarkup(React.createElement(WorkspaceLeftNav, {
    title: 'Rocket',
    projectIcon: { kind: 'emoji', value: '🚀', source: 'orca' },
    collapsed: false,
  }));
  assert.match(emojiMarkup, /data-kind="emoji"[^>]*>🚀<\/span>/);

  // 5) 图片加载失败（onError）时自动回退到首字徽标（使用 React hook dispatcher 验证状态转换）
  const internals = React.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_USE_SHARED_INTERNALS
    ?? React.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED?.ReactCurrentDispatcher;
  if (internals && ('H' in internals || 'current' in internals)) {
    let slot = null;
    const prev = 'H' in internals ? internals.H : internals.current;
    const dispatcher = {
      useState(init) {
        if (slot === null) slot = typeof init === 'function' ? init() : init;
        return [slot, next => { slot = typeof next === 'function' ? next(slot) : next; }];
      },
    };
    if ('H' in internals) internals.H = dispatcher;
    else internals.current = dispatcher;
    try {
      const iconProps = { title: '微购相册', projectIcon: { kind: 'url', url: 'https://example.com/broken.png' }, rail: false };
      const initialEl = ProjectIconBadge(iconProps);
      assert.equal(initialEl.type, 'img');
      assert.equal(typeof initialEl.props.onError, 'function');
      initialEl.props.onError();
      const afterErrorEl = ProjectIconBadge(iconProps);
      assert.equal(afterErrorEl.type, 'span');
      assert.equal(afterErrorEl.props['data-kind'], 'initial');
      assert.equal(afterErrorEl.props.children, '微');

      // URL 变化后自动重试展示新图片
      const retryEl = ProjectIconBadge({ title: '微购相册', projectIcon: { kind: 'url', url: 'https://example.com/good.png' }, rail: false });
      assert.equal(retryEl.type, 'img');
      assert.equal(retryEl.props.src, 'https://example.com/good.png');
    } finally {
      if ('H' in internals) internals.H = prev;
      else internals.current = prev;
    }
  }

  // 6) 尺寸与样式规则断言：展开/收起统一 24×24px、无边框无线条、rounded-sm 在 shell.css
  const workspaceCss = readFileSync(path.join(canvasRoot, 'src/workspace.css'), 'utf8');
  const shellCss = readFileSync(path.join(canvasRoot, 'src/ui/shell.css'), 'utf8');
  assert.match(workspaceCss, /\.workspace-left-project-anchor\s*\{[^}]*inline-size:\s*24px;[^}]*block-size:\s*24px;[^}]*margin-inline-start:\s*4px;/s);
  assert.match(workspaceCss, /\.workspace-left-project-icon,\s*\.workspace-left-project-badge\s*\{[^}]*inline-size:\s*24px;[^}]*block-size:\s*24px;[^}]*border:\s*0;/s);
  assert.match(workspaceCss, /\.workspace-left-project-icon\s*\{[^}]*object-fit:\s*cover;/s);
  assert.doesNotMatch(workspaceCss, /\.workspace-left-project-icon--rail/);
  assert.match(shellCss, /\.workspace-left-project-icon,\s*\.workspace-left-project-badge\s*\{[^}]*border-radius:\s*var\(--rounded-sm\);/s);
});
