import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadBundledModule } from '../helpers/esbuild-test-helper.mjs';

function findElement(node, predicate) {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) {
    for (const child of node) {
      const match = findElement(child, predicate);
      if (match) return match;
    }
    return null;
  }
  if (predicate(node)) return node;
  if (node.props?.children) return findElement(node.props.children, predicate);
  return null;
}

function renderWithHooks(Component, props, { reduced = false } = {}) {
  const internals = React.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
  const previous = internals.H;
  const refs = [];
  internals.H = {
    useRef(initial) {
      const ref = { current: initial };
      refs.push(ref);
      return ref;
    },
    useState(initial) {
      const value = typeof initial === 'function' ? initial() : initial;
      return [value, () => {}];
    },
    useEffect() {},
    useLayoutEffect() {},
    useCallback(fn) { return fn; },
    useMemo(fn) { return fn(); },
    useContext(ctx) { return ctx?._currentValue ?? ctx?.defaultValue; },
    useSyncExternalStore(_, getSnapshot) { return reduced ? true : getSnapshot(); },
  };
  try {
    return { tree: Component(props), refs };
  } finally {
    internals.H = previous;
  }
}

describe('WorkspaceLeftNav 48px 窄条态悬停场景菜单与收起（#244）', () => {
  test('[业务] workspace-left-nav：窄条收起态渲染场景触发器与底部工具图标，展开态渲染标题与场景区', async () => {
    const { WorkspaceLeftNav } = await loadBundledModule('src/workspace/workspace-left-nav.jsx', {
      shimReactDom: true,
      jsx: 'automatic',
    });

    const collapsedHtml = renderToStaticMarkup(React.createElement(WorkspaceLeftNav, {
      title: '测试项目',
      collapsed: true,
      width: 48,
      onCreateScene: () => {},
      onCreateCategory: () => {},
      activeSceneTitle: '首页',
    }, React.createElement('div', { className: 'stub-scenes' }, '场景')));
    assert.match(collapsedHtml, /data-collapsed="true"/);
    assert.match(collapsedHtml, /data-testid="rail-scenes-trigger"/);
    assert.match(collapsedHtml, /data-testid="left-nav-new-btn"/);
    assert.match(collapsedHtml, /data-testid="left-nav-footer-icons"/);

    const expandedHtml = renderToStaticMarkup(React.createElement(WorkspaceLeftNav, {
      title: '测试项目',
      collapsed: false,
      width: 228,
      onCreateScene: () => {},
      onCreateCategory: () => {},
      activeSceneTitle: '首页',
    }, React.createElement('div', { className: 'stub-scenes' }, '场景')));
    assert.match(expandedHtml, /data-collapsed="false"/);
    assert.match(expandedHtml, /data-testid="workspace-left-scenes"/);
    assert.match(expandedHtml, /测试项目/);
    assert.doesNotMatch(expandedHtml, /data-testid="rail-scenes-trigger"/);
  });

  test('[业务] ui/motion：面板滑入预设 → 首帧 opacity: 1、自然减速曲线且支持减敏降级', async () => {
    const { MOTION_DURATION, MOTION_EASE, MOTION_PRESETS, getPanelMotionProps } = await loadBundledModule('src/ui/motion/index.jsx', {
      shimReactDom: true,
      jsx: 'automatic',
    });

    const openProps = getPanelMotionProps(true, { reduced: false, preset: MOTION_PRESETS.panelLeft });
    assert.equal(openProps.initial, false);
    assert.equal(openProps.animate.opacity, 1);
    assert.equal(openProps.animate.x, '0%');
    assert.equal(openProps.transition.opacity.duration, 0, '毛玻璃入场首帧 opacity 立即为 1');
    assert.equal(openProps.transition.default.duration, MOTION_DURATION.base);
    assert.deepEqual(openProps.transition.default.ease, MOTION_EASE.out);

    const closeProps = getPanelMotionProps(false, { reduced: false, preset: MOTION_PRESETS.panelLeft });
    assert.equal(closeProps.animate.opacity, 0);
    assert.equal(closeProps.animate.x, '-110%');
    assert.equal(closeProps.transition.duration, MOTION_DURATION.exit);
    assert.deepEqual(closeProps.transition.ease, MOTION_EASE.in);

    const reducedClose = getPanelMotionProps(false, { reduced: true, preset: MOTION_PRESETS.panelLeft });
    assert.equal(reducedClose.animate.opacity, 0);
    assert.equal(reducedClose.animate.x, '0%', '减敏模式下关闭位移动画');
    assert.equal(reducedClose.transition.duration, MOTION_DURATION.reduced);
  });
});
