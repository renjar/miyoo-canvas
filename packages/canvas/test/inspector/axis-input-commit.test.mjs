import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadBundledModule } from '../helpers/esbuild-test-helper.mjs';
import { findElements, mountHook } from '../helpers/react-hook-harness.mjs';

test('#154 AxisInput 具备乐观值与 pendingInput 复位契约，失焦与异步回写不再弹回原值', async t => {
  const savedWindow = globalThis.window;
  const savedDoc = globalThis.document;
  const savedCss = globalThis.CSS;
  const savedRaf = globalThis.requestAnimationFrame;
  const savedCancelRaf = globalThis.cancelAnimationFrame;
  globalThis.window = {
    document: { documentElement: { dataset: {} }, activeElement: null },
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  };
  globalThis.document = globalThis.window.document;
  globalThis.CSS = { supports: () => true };
  globalThis.requestAnimationFrame = () => 0;
  globalThis.cancelAnimationFrame = () => {};
  t.after(() => {
    globalThis.window = savedWindow;
    globalThis.document = savedDoc;
    globalThis.CSS = savedCss;
    globalThis.requestAnimationFrame = savedRaf;
    globalThis.cancelAnimationFrame = savedCancelRaf;
  });

  const { AxisInput, CssInput, FourSideRow } = await loadBundledModule('src/inspector/canvas-inspector-controls.jsx', {
    shimReactDom: true,
    jsx: 'automatic',
  });

  // 1) AxisInput 提交后乐观保留新值，Enter / Shift+ArrowUp 递增 key 复位 NumberInput 残留 pendingInput
  let resolveCommit;
  const submitted = [];
  const axisProps = {
    icon: 'Scan',
    label: '圆角',
    value: 16,
    min: 0,
    max: 100,
    targetKey: 'doc:#btn',
    onChange: next => new Promise(resolve => {
      submitted.push(next);
      resolveCommit = resolve;
    }),
  };
  const axisHook = mountHook(AxisInput, [axisProps]);
  const getNumInput = tree => findElements(tree, el => el.props && 'formatValue' in el.props)[0];
  const initialInput = getNumInput(axisHook.result);
  assert.equal(initialInput.key, 'doc:#btn:0');
  assert.equal(initialInput.props.value, 16);

  initialInput.props.onChange(24);
  axisHook.render([axisProps]);
  const optimisticInput = getNumInput(axisHook.result);
  assert.equal(optimisticInput.props.value, 24, '异步提交未返回前应保留乐观值');
  assert.deepEqual(submitted, [24]);

  optimisticInput.props.onEnter();
  axisHook.render([axisProps]);
  assert.equal(getNumInput(axisHook.result).key, 'doc:#btn:1', 'Enter 提交后应重置 NumberInput key');

  resolveCommit(true);
  await Promise.resolve();
  axisHook.unmount();

  // 2) FourSideRow 透传 onChange 返回的 Promise
  const sentinel = Promise.resolve(true);
  const fourSideHook = mountHook(FourSideRow, [{
    item: { property: 'padding', label: '内边距', value: '8px', targetKey: 'doc:#card' },
    unifiedIcon: 'Square',
    sides: [
      { label: '上' }, { label: '右' }, { label: '下' }, { label: '左' },
    ],
    toggleLabel: '展开四边',
    onChange: () => sentinel,
  }]);
  const unifiedAxis = findElements(fourSideHook.result, el => el.type === AxisInput)[0];
  assert.equal(unifiedAxis.props.onChange(12, 'g1'), sentinel, 'FourSideRow 必须透传 Promise 以便 AxisInput 跟踪提交态');
  fourSideHook.unmount();

  // 3) CssInput 输入合法值后失焦不得回退旧值
  const cssCalls = [];
  const cssProps = {
    item: { property: 'color', label: '颜色', value: '#111111', targetKey: 'doc:#t' },
    onChange: next => {
      cssCalls.push(next);
      return Promise.resolve(true);
    },
  };
  const cssHook = mountHook(CssInput, [cssProps]);
  const getTextInput = tree => findElements(tree, el => el.props && el.props['data-style-property'] === 'color')[0];
  getTextInput(cssHook.result).props.onFocus();
  getTextInput(cssHook.result).props.onChange('#223344');
  cssHook.render([cssProps]);
  getTextInput(cssHook.result).props.onBlur();
  cssHook.render([cssProps]);
  assert.equal(getTextInput(cssHook.result).props.value, '#223344');
  assert.deepEqual(cssCalls, ['#223344']);
  cssHook.unmount();
});

test('#154 AxisInput 渲染 NumberInput 并正确透传 value、units、min/max 与 formatValue', async () => {
  const savedWindow = globalThis.window;
  const savedCss = globalThis.CSS;
  const savedRaf = globalThis.requestAnimationFrame;
  const savedCancelRaf = globalThis.cancelAnimationFrame;
  globalThis.window = {
    document: { documentElement: { dataset: {} } },
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  };
  globalThis.CSS = { supports: () => true };
  globalThis.requestAnimationFrame = () => 0;
  globalThis.cancelAnimationFrame = () => {};
  try {
    const { AxisInput } = await loadBundledModule('src/inspector/canvas-inspector-controls.jsx');
    const html = renderToStaticMarkup(React.createElement(AxisInput, {
      icon: 'Scan',
      label: '圆角',
      value: 16,
      min: 0,
      max: 100,
      units: '%',
      targetKey: 'doc:#btn',
      onChange: () => Promise.resolve(true),
    }));
    assert.ok(html.includes('role="spinbutton"'));
    assert.ok(html.includes('value="16"'));
    assert.ok(html.includes('aria-valuenow="16"'));
    assert.ok(html.includes('aria-valuemin="0"'));
    assert.ok(html.includes('aria-valuemax="100"'));
    assert.ok(html.includes('%'));
  } finally {
    globalThis.window = savedWindow;
    globalThis.CSS = savedCss;
    globalThis.requestAnimationFrame = savedRaf;
    globalThis.cancelAnimationFrame = savedCancelRaf;
  }
});

test('#154 style-drafts hydrate 同步回滚时保留编辑错误提示，避免静默闪回', async () => {
  const { useStyleDrafts } = await loadBundledModule('src/inspector/style-drafts.jsx', {
    shimReactDom: true,
    jsx: 'automatic',
  });
  const frame = {
    documentKey: 'doc-1',
    ready: true,
    state: { route: '/', scrollX: 0, scrollY: 0 },
    async request() {
      throw new Error('样式应用失败');
    },
  };
  const baseProps = {
    bridges: { get: () => frame, subscribe: () => () => {}, entries: () => [], version: () => 0, snapshotRevision: () => 0 },
    board: { id: 'b1', source: { kind: 'url', service: 'web', path: '/' } },
    locateBoard: () => {},
    onPick: () => {},
    mode: 'edit',
    active: true,
    sheetItems: [],
    sheetLoaded: true,
    boards: new Map([['b1', { id: 'b1', source: { kind: 'url', service: 'web', path: '/' } }]]),
  };
  const hook = mountHook(useStyleDrafts, [baseProps]);
  // 1) 通过 clear/edit 触发失败的异步操作写入 notice
  await hook.result.clear();
  await hook.result.flush();
  hook.render([baseProps], { flushEffects: true });
  const noticeAfterError = hook.result.notice;
  // 2) hydrate 同步回滚触发后（sheetItems 变更）不得抹掉已有 notice
  hook.render([{ ...baseProps, sheetItems: [{ id: 's1', kind: 'style', status: 'pending', target: { sceneId: 'b1', route: '/' }, changes: [] }] }], { flushEffects: true });
  await hook.result.flush();
  hook.render([{ ...baseProps, sheetItems: [{ id: 's1', kind: 'style', status: 'pending', target: { sceneId: 'b1', route: '/' }, changes: [] }] }]);
  assert.equal(hook.result.notice, noticeAfterError, 'hydrate 同步回滚时必须保留原有错误提示');
  hook.unmount();
});
