import assert from 'node:assert/strict';
import test from 'node:test';
import { floatingPanelPosition, nextFloatingHidden, visibilityRatio } from '../../src/workspace/floating-panel.mjs';

const box = (left, top, right, bottom) => ({ left, top, right, bottom });
const viewport = box(0, 0, 1000, 720);
const size = { width: 280, height: 360 };

test('有空间时贴在对象右侧', () => {
  assert.deepEqual(floatingPanelPosition(box(240, 140, 440, 290), viewport, [], size),
    { side: 'right', left: 456, top: 140, ...size });
});

test('右侧放不下时换左侧', () => {
  assert.deepEqual(floatingPanelPosition(box(700, 170, 900, 430), viewport, [], size),
    { side: 'left', left: 404, top: 170, ...size });
});

test('两侧都放不下时贴边并缩短面板，保留对象可见', () => {
  const result = floatingPanelPosition(box(200, 0, 800, 480), viewport, [], size);
  assert.deepEqual(result, { side: 'bottom', left: 520, top: 496, width: 280, height: 208 });
});

test('宽对象/Section 回退到下方且空间充裕时，靠目标右缘对齐并紧贴下缘', () => {
  const shortPanel = { width: 280, height: 200 };
  const wideSection = box(120, 80, 880, 260);
  assert.deepEqual(floatingPanelPosition(wideSection, viewport, [], shortPanel),
    { side: 'bottom', left: 600, top: 276, ...shortPanel });
});

test('宽对象/Section 回退到上方且空间充裕时，靠目标右缘对齐并避开障碍物', () => {
  const shortPanel = { width: 280, height: 200 };
  const wideBoard = box(120, 420, 880, 680);
  assert.deepEqual(floatingPanelPosition(wideBoard, viewport, [], shortPanel),
    { side: 'top', left: 600, top: 204, ...shortPanel });

  const sidebar = box(0, 0, 380, 720);
  const shifted = floatingPanelPosition(wideBoard, viewport, [sidebar], shortPanel);
  assert.equal(shifted.side, 'top');
  assert.equal(shifted.top, 204);
  assert.equal(shifted.left, 600);
  assert.ok(shifted.left >= sidebar.right + 16);
});

test('上下回退右缘对齐超出视口边界时贴边夹紧', () => {
  const shortPanel = { width: 280, height: 200 };
  // target.right 超出视口右侧安全区（984），应夹紧到 984 - 280 = 704
  const overflowRight = box(200, 80, 1100, 260);
  assert.deepEqual(floatingPanelPosition(overflowRight, viewport, [], shortPanel),
    { side: 'bottom', left: 704, top: 276, ...shortPanel });

  // 窄视口下 target.right - width 小于左侧安全区（16），应夹紧到 16
  const narrowViewport = box(0, 0, 400, 720);
  const overflowLeft = box(-100, 80, 200, 260);
  const clampedLeft = floatingPanelPosition(overflowLeft, narrowViewport, [], shortPanel);
  assert.equal(clampedLeft.side, 'bottom');
  assert.equal(clampedLeft.left, 16);
});

test('工具胶囊占住右边时，先尝试在同侧滑开放置', () => {
  const target = box(275, 100, 650, 240);
  const tools = box(900, 80, 980, 170);
  assert.deepEqual(floatingPanelPosition(target, viewport, [tools], size),
    { side: 'right', left: 666, top: 186, ...size });
});

test('可见比例：对象小于视口时按对象面积计算', () => {
  assert.equal(visibilityRatio(box(100, 100, 300, 300), viewport), 1);
  assert.equal(visibilityRatio(box(-100, 100, 100, 300), viewport), 0.5);
  assert.equal(visibilityRatio(box(-161, 100, 39, 300), viewport), 0.195);
  assert.equal(visibilityRatio(box(1100, 100, 1300, 300), viewport), 0);
  assert.equal(visibilityRatio(box(100, 100, 100, 300), viewport), 0);
});

test('可见比例：对象大于视口时按视口面积计算', () => {
  assert.equal(visibilityRatio(box(-400, -300, 1400, 1020), viewport), 1);
  assert.equal(visibilityRatio(box(500, -200, 2000, 1000), viewport), 0.5);
  assert.equal(visibilityRatio(box(850, -200, 2000, 1000), viewport), 0.15);
  assert.equal(visibilityRatio(box(1000, -200, 2000, 1000), viewport), 0);
});

test('滞回：<20% 隐藏，≥30% 恢复，中间区间保持上一状态', () => {
  assert.equal(nextFloatingHidden(0, false), true);
  assert.equal(nextFloatingHidden(0.199, false), true);
  assert.equal(nextFloatingHidden(0.199, true), true);
  assert.equal(nextFloatingHidden(0.2, false), false);
  assert.equal(nextFloatingHidden(0.2, true), true);
  assert.equal(nextFloatingHidden(0.25, false), false);
  assert.equal(nextFloatingHidden(0.25, true), true);
  assert.equal(nextFloatingHidden(0.299, false), false);
  assert.equal(nextFloatingHidden(0.299, true), true);
  assert.equal(nextFloatingHidden(0.3, false), false);
  assert.equal(nextFloatingHidden(0.3, true), false);
  assert.equal(nextFloatingHidden(1, true), false);
});

test('移除出视口停靠逻辑：完全在左侧外时不再反向贴右边缘', () => {
  const result = floatingPanelPosition(box(-300, 150, -20, 400), viewport, [], size);
  assert.notEqual(result.side, 'left');
});

test('浮动面板切换画板时不触发跨坐标飞移，仅在 Pin/取消 Pin 时播放位移动效', async () => {
  const { loadBundledModule } = await import('../helpers/esbuild-test-helper.mjs');
  const { mountHook } = await import('../helpers/react-hook-harness.mjs');
  const { useFloatingPanel } = await loadBundledModule('src/workspace/floating-panel.jsx', { shimReactDom: true, jsx: 'automatic' });
  const { usePanelToggles } = await loadBundledModule('src/workspace/use-panel-toggles.jsx', { shimReactDom: true, jsx: 'automatic' });

  const surface = { offsetHeight: 200 };
  const plane = {
    getBoundingClientRect: () => ({ left: 0, top: 0, right: 1200, bottom: 800, width: 1200, height: 800 }),
    querySelector: () => null,
    closest: () => null,
  };
  const panel = {
    dataset: {},
    style: { setProperty() {} },
    getBoundingClientRect: () => ({ left: 0, top: 0, right: 280, bottom: 200, width: 280, height: 200 }),
    parentElement: { querySelector: sel => (sel === '.canvas-plane' ? plane : null) },
    closest: () => null,
    contains: () => false,
    querySelector: sel => (sel === '.workspace-inspector' ? surface : null),
    querySelectorAll: () => [],
    addEventListener() {},
    removeEventListener() {},
  };
  const savedMO = globalThis.MutationObserver;
  const savedRO = globalThis.ResizeObserver;
  const savedRaf = globalThis.requestAnimationFrame;
  const savedCancelRaf = globalThis.cancelAnimationFrame;
  const savedMatrix = globalThis.DOMMatrixReadOnly;
  const savedDoc = globalThis.document;
  const savedInnerW = globalThis.innerWidth;
  const savedInnerH = globalThis.innerHeight;
  const savedMatchMedia = globalThis.matchMedia;
  globalThis.MutationObserver = class { observe() {} disconnect() {} };
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  globalThis.requestAnimationFrame = () => 1;
  globalThis.cancelAnimationFrame = () => {};
  globalThis.DOMMatrixReadOnly = class { constructor() { this.a = 1; this.d = 1; this.e = 0; this.f = 0; } };
  globalThis.document = { activeElement: null, addEventListener() {}, removeEventListener() {}, querySelector: () => null };
  globalThis.innerWidth = 1200;
  globalThis.innerHeight = 800;
  globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

  try {
    const events = [];
    const motion = {
      snapshot: () => events.push('snapshot'),
      play: () => events.push('play'),
    };
    const panelRef = { current: panel };
    const hook = mountHook(useFloatingPanel, [panelRef, true, { id: 'b1', x: 100, y: 100, w: 300, h: 400 }, null, motion, () => {}, false, true]);
    hook.flush();
    assert.deepEqual(events, ['play'], 'useFloatingPanel 只调用 play 不得自己调用 snapshot');
    assert.ok(panel.dataset.floatingSide);

    // 切换选中画板仍不触发 snapshot
    events.length = 0;
    hook.render([panelRef, true, { id: 'b2', x: 500, y: 200, w: 300, h: 400 }, null, motion, () => {}, false, true], { flushEffects: true });
    assert.deepEqual(events, ['play']);
    hook.unmount();

    // Pin/取消 Pin 由 usePanelToggles 调用 inspectorMotion.snapshot
    const togglesHook = mountHook(usePanelToggles, [{
      storage: null,
      resumeEdit: false,
      hasInitialBoard: true,
      bridges: { entries: () => [], subscribe: () => () => {} },
      canvasActive: false,
    }]);
    let snapshotCalled = false;
    togglesHook.result.inspectorRef.current = panel;
    const origSnapshot = togglesHook.result.inspectorMotion.snapshot;
    togglesHook.result.inspectorMotion.snapshot = el => {
      snapshotCalled = el === panel;
      return origSnapshot?.(el);
    };
    togglesHook.result.toggleInspectorPin();
    assert.equal(snapshotCalled, true, 'toggleInspectorPin 必须调用 inspectorMotion.snapshot');
    togglesHook.unmount();
  } finally {
    globalThis.MutationObserver = savedMO;
    globalThis.ResizeObserver = savedRO;
    globalThis.requestAnimationFrame = savedRaf;
    globalThis.cancelAnimationFrame = savedCancelRaf;
    globalThis.DOMMatrixReadOnly = savedMatrix;
    globalThis.document = savedDoc;
    globalThis.innerWidth = savedInnerW;
    globalThis.innerHeight = savedInnerH;
    globalThis.matchMedia = savedMatchMedia;
  }
});

test('未钉住浮板关闭时保留浮动定位与 data-floating-side 原地淡出，仅取消浮动（如 Pin）时才复位', async () => {
  const { loadBundledModule } = await import('../helpers/esbuild-test-helper.mjs');
  const { mountHook } = await import('../helpers/react-hook-harness.mjs');
  const { useFloatingPanel } = await loadBundledModule('src/workspace/floating-panel.jsx', { shimReactDom: true, jsx: 'automatic' });

  const panel = { dataset: { floatingSide: 'right', floatingHidden: 'true' } };
  const panelRef = { current: panel };
  const plays = [];
  const motion = { play: node => plays.push(node) };
  const hiddenChanges = [];

  // floating=true（未钉住浮板关闭）：保留 floatingSide 与 floatingHidden，原地淡出
  const keepHook = mountHook(useFloatingPanel, [panelRef, false, null, null, motion, v => hiddenChanges.push(v), false, true]);
  keepHook.flush();
  assert.equal(panel.dataset.floatingSide, 'right');
  assert.equal(panel.dataset.floatingHidden, 'true');
  assert.equal(plays.length, 0);
  keepHook.unmount();

  // floating=false（取消浮动/Pin）：清理 dataset 并触发 motion.play
  const resetHook = mountHook(useFloatingPanel, [panelRef, false, null, null, motion, v => hiddenChanges.push(v), false, false]);
  resetHook.flush();
  assert.equal(panel.dataset.floatingSide, undefined);
  assert.equal(panel.dataset.floatingHidden, undefined);
  assert.deepEqual(hiddenChanges, [false]);
  assert.equal(plays.length, 1);
  resetHook.unmount();
});
