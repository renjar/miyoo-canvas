import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadBundledModule } from '../helpers/esbuild-test-helper.mjs';

test('[业务] 右栏全屏隐藏态下 .canvas-scene-slot[inert] 不得将画布设为 visibility: hidden', () => {
  const cssPath = path.resolve(import.meta.dirname, '../../src/workspace.css');
  const css = fs.readFileSync(cssPath, 'utf8');
  assert.doesNotMatch(css, /\.canvas-scene-slot\[inert\]\s*\{[^}]*visibility\s*:\s*hidden/);
  assert.match(
    css,
    /\.canvas-scene-slot\[inert\]:not\(\[data-hidden-by-right-fullscreen="true"\]\)\s*\{[^}]*visibility\s*:\s*hidden/,
  );
  assert.match(
    css,
    /\.workspace-canvas-stage\[data-hidden-by-right-fullscreen="true"\]\s*\{[^}]*visibility\s*:\s*visible[^}]*opacity\s*:\s*1/,
  );
});

test('[业务] 工作台左右侧边栏渲染 ChevronsLeft/ChevronsRight 极简图标，恢复按钮挂载 .ui-glass 且左栏展开收起复用同一头像节点', async () => {
  const { icons } = await loadBundledModule('src/ui/icons.jsx', { shimReactDom: true, jsx: 'automatic' });
  const { WorkspaceLeftNav } = await loadBundledModule('src/workspace/workspace-left-nav.jsx', { shimReactDom: true, jsx: 'automatic' });
  const { WorkspaceRightPane } = await loadBundledModule('src/workspace/workspace-right-pane.jsx', { shimReactDom: true, jsx: 'automatic' });
  const { WorkspaceShell } = await loadBundledModule('src/workspace/workspace-shell.jsx', { shimReactDom: true, jsx: 'automatic' });

  // 1) icons 注册表包含 ChevronsLeft / ChevronsRight / Minimize2 / Maximize2 静态组件
  assert.ok(icons.ChevronsLeft, 'icons 应注册 ChevronsLeft');
  assert.ok(icons.ChevronsRight, 'icons 应注册 ChevronsRight');
  assert.ok(icons.Maximize2, 'icons 应注册 Maximize2');
  assert.ok(icons.Minimize2, 'icons 应注册 Minimize2');

  // 2) 左侧栏展开态 / 收起态：统一 header 结构与同一头像节点，且图标在 ChevronsLeft / ChevronsRight 间切换
  const leftExpanded = renderToStaticMarkup(React.createElement(WorkspaceLeftNav, {
    title: '微购相册',
    projectIcon: { kind: 'url', url: 'https://example.com/logo.png', source: 'orca' },
    collapsed: false,
  }));
  const leftCollapsed = renderToStaticMarkup(React.createElement(WorkspaceLeftNav, {
    title: '微购相册',
    projectIcon: { kind: 'url', url: 'https://example.com/logo.png', source: 'orca' },
    collapsed: true,
  }));
  assert.match(leftExpanded, /lucide-chevrons-left/);
  assert.match(leftCollapsed, /lucide-chevrons-right/);
  assert.doesNotMatch(leftExpanded, /lucide-panel-left/);
  assert.doesNotMatch(leftCollapsed, /lucide-panel-left/);
  assert.match(leftExpanded, /data-testid="left-nav-project-icon"/);
  assert.match(leftCollapsed, /data-testid="left-nav-project-icon"/);
  assert.doesNotMatch(leftCollapsed, /workspace-left-header--rail/);

  // 3) 右侧栏展开态：顶栏收起按钮使用 ChevronsRight
  const rightHtml = renderToStaticMarkup(React.createElement(WorkspaceRightPane, {
    tabs: [{ id: 'tab-1', kind: 'inspector', title: '属性' }],
    activeTabId: 'tab-1',
    collapsed: false,
    onToggleCollapsed: () => {},
  }));
  assert.match(rightHtml, /data-testid="right-pane-collapse-btn"[\s\S]*?lucide-chevrons-right/);
  assert.doesNotMatch(rightHtml, /lucide-panel-right-close/);
  assert.match(rightHtml, /data-testid="right-pane-fullscreen-btn"[\s\S]*?lucide-maximize-2/);

  const rightFullscreenHtml = renderToStaticMarkup(React.createElement(WorkspaceRightPane, {
    tabs: [{ id: 'tab-1', kind: 'inspector', title: '属性' }],
    activeTabId: 'tab-1',
    fullscreen: true,
    onToggleFullscreen: () => {},
  }));
  assert.match(rightFullscreenHtml, /data-testid="right-pane-fullscreen-btn"[\s\S]*?lucide-minimize-2/);
  assert.doesNotMatch(rightFullscreenHtml, /lucide-panel-right/);

  // 4) 右侧收起后右上角恢复入口挂载 .ui-glass 并使用 ChevronsLeft
  const baseLayout = {
    leftEffectiveCollapsed: false,
    leftEffectiveWidth: 240,
    leftWidthPref: 240,
    fontScale: 1,
    rightOpen: false,
    rightCollapsed: true,
    rightHasTabs: true,
    rightPane: { tabs: [{ id: 'tab-1', kind: 'inspector', title: '属性' }], activeTabId: 'tab-1', fullscreen: false },
    activeRightTab: { id: 'tab-1', kind: 'inspector', title: '属性' },
    canvasFullscreen: false,
    setLeftCollapsed: () => {},
    setLeftWidth: () => {},
    resetLeftWidth: () => {},
    openTab: () => {},
    setRightCollapsed: () => {},
    toggleRightCollapsed: () => {},
    toggleRightFullscreen: () => {},
    setActiveRightWidth: () => {},
    activateTab: () => {},
    exitCanvasFullscreen: () => {},
  };
  const shellCollapsedRight = renderToStaticMarkup(React.createElement(WorkspaceShell, {
    title: '微购相册',
    layout: baseLayout,
    drawerLayout: false,
    isPublicReview: false,
    navigation: false,
    setNavigation: () => {},
    connected: true,
    hasAgents: false,
    agents: [],
    slots: { entries: () => [] },
    children: React.createElement('div', null, 'canvas'),
  }));
  assert.match(shellCollapsedRight, /workspace-right-restore-btn ui-glass/);
  assert.match(shellCollapsedRight, /data-testid="workspace-right-restore-btn"[\s\S]*?lucide-chevrons-left/);

  // 5) 全屏画布恢复入口同样挂载 .ui-glass 并使用 ChevronsRight
  const shellFullscreen = renderToStaticMarkup(React.createElement(WorkspaceShell, {
    title: '微购相册',
    layout: { ...baseLayout, canvasFullscreen: true, rightCollapsed: false },
    drawerLayout: false,
    isPublicReview: false,
    navigation: false,
    setNavigation: () => {},
    connected: true,
    hasAgents: false,
    agents: [],
    slots: { entries: () => [] },
    children: React.createElement('div', null, 'canvas'),
  }));
  assert.match(shellFullscreen, /workspace-fullscreen-restore-btn ui-glass/);
  assert.match(shellFullscreen, /workspace-fullscreen-restore-btn ui-glass[\s\S]*?lucide-chevrons-right/);

  // 6) 左栏上半部分分割线类名
  const leftWithQuick = renderToStaticMarkup(React.createElement(WorkspaceLeftNav, {
    title: '微购相册',
    onCreateScene: () => {},
    collapsed: false,
  }));
  assert.match(leftWithQuick, /class="ui-divider astryx-divider workspace-left-quick-divider"/);

  // 7) 需求看板入口仅作快捷动作，不展示选中态
  const { RequirementBoardNavEntry } = await loadBundledModule('src/requirement-board/requirement-board-entry.jsx', { shimReactDom: true, jsx: 'automatic' });
  const reqEntryHtml = renderToStaticMarkup(React.createElement(RequirementBoardNavEntry, {
    collapsed: false,
    active: true,
    onOpen: () => {},
  }));
  assert.doesNotMatch(reqEntryHtml, /aria-current="page"|data-selected="true"/);
});
