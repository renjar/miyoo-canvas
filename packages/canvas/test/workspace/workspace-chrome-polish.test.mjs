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

test('[业务] 左栏遵循 Astryx SideNav 原生 railMotion（motion.css 无左栏宽度过渡）且整列图标锁死中轴线', () => {
  const motionCssPath = path.resolve(import.meta.dirname, '../../src/ui/motion/motion.css');
  const motionCss = fs.readFileSync(motionCssPath, 'utf8');
  assert.doesNotMatch(motionCss, /\.workspace-left-shell\s*\{[^}]*transition\s*:/);
  assert.doesNotMatch(motionCss, /\.workspace-left-header-title\s*\{[^}]*transition\s*:/);
  assert.match(motionCss, /\.workspace-right-pane\s*\{[^}]*transition\s*:/);

  const workspaceCssPath = path.resolve(import.meta.dirname, '../../src/workspace.css');
  const workspaceCss = fs.readFileSync(workspaceCssPath, 'utf8');
  assert.match(
    workspaceCss,
    /\.workspace-left-project-anchor\s*\{[^}]*inline-size:\s*24px;[^}]*block-size:\s*24px;[^}]*margin-inline-start:\s*4px;/,
  );
  assert.match(workspaceCss, /\.workspace-left-top-slot\s*\{[^}]*inline-size\s*:\s*100%/);
  assert.match(workspaceCss, /\.workspace-rail-scene-region\s*\{[^}]*inline-size\s*:\s*100%/);
  assert.match(
    workspaceCss,
    /\.workspace-left-footer-collapse\s*\{[^}]*inline-size\s*:\s*calc\(48px \* var\(--ui-font-scale, 1\) - 2 \* var\(--spacing-2, 8px\)\)/,
  );

  const reqBoardCssPath = path.resolve(import.meta.dirname, '../../src/ui/requirement-board.css');
  const reqBoardCss = fs.readFileSync(reqBoardCssPath, 'utf8');
  assert.match(reqBoardCss, /\.req-board-entry-wrap--rail\s*\{[^}]*inline-size\s*:\s*100%[^}]*justify-content\s*:\s*center/);

  const iconsCssPath = path.resolve(import.meta.dirname, '../../src/ui/icons.css');
  const iconsCss = fs.readFileSync(iconsCssPath, 'utf8');
  assert.match(iconsCss, /\[data-glyph-size="14"\]\s*\{\s*width:\s*14px;\s*height:\s*14px;\s*min-width:\s*14px;\s*min-height:\s*14px;\s*\}/);
  assert.match(iconsCss, /\[data-glyph-size="15"\]\s*\{\s*width:\s*15px;\s*height:\s*15px;\s*min-width:\s*15px;\s*min-height:\s*15px;\s*\}/);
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
  assert.match(leftExpanded, /class="ui-morph-glyph"[^>]*data-morph="sidebar-collapse"[\s\S]*?lucide-chevrons-left[\s\S]*?data-glyph="ChevronsLeft"/);
  assert.match(leftCollapsed, /class="ui-morph-glyph"[^>]*data-morph="sidebar-collapse"[\s\S]*?lucide-chevrons-right[\s\S]*?data-glyph="ChevronsRight"/);
  assert.doesNotMatch(leftExpanded, /lucide-panel-left/);
  assert.doesNotMatch(leftCollapsed, /lucide-panel-left/);
  assert.match(leftExpanded, /data-testid="left-nav-project-icon"/);
  assert.match(leftCollapsed, /data-testid="left-nav-project-icon"/);
  assert.doesNotMatch(leftCollapsed, /workspace-left-header--rail/);

  // 3) 右侧栏展开态：顶栏收起按钮使用 ChevronsRight，铺满按钮接入 MorphGlyph
  const rightHtml = renderToStaticMarkup(React.createElement(WorkspaceRightPane, {
    tabs: [{ id: 'tab-1', kind: 'inspector', title: '属性' }],
    activeTabId: 'tab-1',
    collapsed: false,
    onToggleCollapsed: () => {},
  }));
  assert.match(rightHtml, /data-testid="right-pane-collapse-btn"[\s\S]*?lucide-chevrons-right/);
  assert.doesNotMatch(rightHtml, /lucide-panel-right-close/);
  assert.match(rightHtml, /data-testid="right-pane-fullscreen-btn"[\s\S]*?class="ui-morph-glyph"[^>]*data-morph="pane-fullscreen"[\s\S]*?lucide-maximize-2[\s\S]*?data-glyph="Maximize2"/);

  const rightFullscreenHtml = renderToStaticMarkup(React.createElement(WorkspaceRightPane, {
    tabs: [{ id: 'tab-1', kind: 'inspector', title: '属性' }],
    activeTabId: 'tab-1',
    fullscreen: true,
    onToggleFullscreen: () => {},
  }));
  assert.match(rightFullscreenHtml, /data-testid="right-pane-fullscreen-btn"[\s\S]*?class="ui-morph-glyph"[^>]*data-morph="pane-fullscreen"[\s\S]*?lucide-minimize-2[\s\S]*?data-glyph="Minimize2"/);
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
