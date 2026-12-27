import React from 'react';
import { DocsBrowserPane } from './docs-browser-pane';
import { DOCS_BROWSER_DEFAULT_TITLE, DOCS_BROWSER_PANE_KIND } from './docs-browser-model.mjs';

export const DOCS_BROWSER_MENU_ITEM = Object.freeze({
  id: DOCS_BROWSER_PANE_KIND,
  kind: DOCS_BROWSER_PANE_KIND,
  paneKind: DOCS_BROWSER_PANE_KIND,
  section: 'pane',
  label: DOCS_BROWSER_DEFAULT_TITLE,
  icon: 'Globe',
  order: 10,
});

export function createDocsBrowserPaneDefinition({
  projectSlug = 'default',
  storage = null,
  viewportAdapter = null,
  onRenameTab = null,
  onNotify = null,
} = {}) {
  return Object.freeze({
    kind: DOCS_BROWSER_PANE_KIND,
    label: DOCS_BROWSER_DEFAULT_TITLE,
    icon: 'Globe',
    singleton: false,
    addable: true,
    defaultWidth: 560,
    minWidth: 360,
    maxWidth: 960,
    render: ({ tab, active }) => (
      <DocsBrowserPane
        tab={tab}
        active={active}
        projectSlug={projectSlug}
        storage={storage}
        viewportAdapter={viewportAdapter}
        onTitleChange={nextTitle => onRenameTab?.(tab.id, nextTitle)}
        onNotify={onNotify}
      />
    ),
  });
}

/**
 * 按声明式挂载口注册通用「网页文档 / 内置浏览器」扩展。
 * 严格受 enabled（!isPublicReview && capabilities.canUseDocsBrowser）门控。
 */
export function registerDocsBrowserExtension({
  newMenu = null,
  rightPanes = null,
  enabled = true,
  projectSlug = 'default',
  storage = null,
  viewportAdapter = null,
  onRenameTab = null,
  onNotify = null,
} = {}) {
  if (!enabled) return false;
  if (newMenu && !newMenu.paneItems().some(item => item.id === DOCS_BROWSER_MENU_ITEM.id)) {
    newMenu.register(DOCS_BROWSER_MENU_ITEM);
  }
  if (rightPanes && !rightPanes.get(DOCS_BROWSER_PANE_KIND)) {
    rightPanes.register(createDocsBrowserPaneDefinition({
      projectSlug,
      storage,
      viewportAdapter,
      onRenameTab,
      onNotify,
    }));
  }
  return true;
}

/**
 * 汇总左栏「+ 新建」下段与右栏 `+` 菜单项，并按能力门控过滤内置浏览器入口。
 */
export function resolveAddablePaneItems({ newMenu, rightPaneRegistry, canUseDocsBrowser = false }) {
  const fromMenu = (newMenu?.paneItems?.() ?? []).filter(
    item => canUseDocsBrowser || (item.paneKind ?? item.kind ?? item.id) !== DOCS_BROWSER_PANE_KIND,
  );
  const registeredIds = new Set(fromMenu.map(item => item.paneKind ?? item.kind ?? item.id));
  const defaultDocsItem = canUseDocsBrowser && !registeredIds.has(DOCS_BROWSER_PANE_KIND)
    ? [DOCS_BROWSER_MENU_ITEM]
    : [];
  if (defaultDocsItem.length > 0) registeredIds.add(DOCS_BROWSER_PANE_KIND);
  const fromPanes = rightPaneRegistry.addable()
    .filter(type => !registeredIds.has(type.kind) && (canUseDocsBrowser || type.kind !== DOCS_BROWSER_PANE_KIND))
    .map(type => ({ id: type.kind, kind: type.kind, paneKind: type.kind, label: type.label, icon: type.icon }));
  return [...fromMenu, ...defaultDocsItem, ...fromPanes];
}
