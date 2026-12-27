import React from 'react';
import { Drawer } from '../ui/controls';
import { LiquidGlassDefs, PanelClose, PanelHeader, PanelShell, ToolButton } from '../ui';
import { WorkspaceLeftNav } from './workspace-left-nav';
import { WorkspaceRightPane } from './workspace-right-pane';
import { StatusBar } from './status-bar';
import { WorkspaceChangeSheetLayer } from './workspace-change-sheet';
import { createRightPaneRegistry } from './workspace-registry.mjs';
import { workspaceRightPanes } from './workspace-slots';

/**
 * 构建右栏多标签面板注册表：内置「属性」「变更清单」两个单例面板，并合入外部扩展注册项。
 */
export function createBuiltinRightPaneRegistry(extraRegistry = workspaceRightPanes) {
  const registry = createRightPaneRegistry([
    {
      kind: 'inspector',
      label: '属性',
      icon: 'SlidersHorizontal',
      singleton: true,
      addable: false,
      defaultWidth: 300,
      minWidth: 260,
      maxWidth: 460,
      render: () => null,
    },
    {
      kind: 'changes',
      label: '变更清单',
      icon: 'ListTodo',
      singleton: true,
      addable: false,
      defaultWidth: 360,
      minWidth: 300,
      maxWidth: 560,
      render: () => null,
    },
  ]);
  for (const ext of extraRegistry?.list?.() ?? []) {
    if (!registry.get(ext.kind)) registry.register(ext);
  }
  return registry;
}

/**
 * 工作台单轨上下两大块（左中右三栏 + 底部通栏）布局壳。
 * 布局壳与业务模块完全解耦：所有业务区域与扩展槽通过 props 与声明式注册表挂载。
 */
export function WorkspaceShell({
  title,
  layout,
  drawerLayout,
  isPublicReview,
  navigation,
  setNavigation,
  toggleScenePanel,
  onCreateScene,
  onCreateCategory,
  addablePaneItems,
  leftTopSlots,
  serviceLoginAction,
  globalSettingsTrigger,
  activeSceneTitle,
  scenePanelContent,
  scenesEmpty,
  rightPaneRegistry,
  onCloseRightTab,
  renderRightTabContent,
  hasInspector,
  inspectorOpen,
  setInspectorOpen,
  inspectorClose,
  inspector,
  companionOverlay,
  connected,
  hasAgents,
  agents,
  slots,
  statusToast,
  canManageChanges,
  changeSheetOpen,
  changeSheetProps,
  overlaysFooter,
  children,
}) {
  return (
    <div
      className="workspace"
      data-canvas-fullscreen={layout.canvasFullscreen ? 'true' : undefined}
      data-right-open={!drawerLayout && layout.rightOpen ? 'true' : undefined}
      data-right-fullscreen={!drawerLayout && layout.rightPane.fullscreen ? 'true' : undefined}
      data-drawer={drawerLayout ? 'true' : undefined}
      data-testid="workspace-root"
    >
      <div className="workspace-upper">
        {!drawerLayout && !layout.canvasFullscreen && (
          <WorkspaceLeftNav
            title={title}
            collapsed={layout.leftEffectiveCollapsed}
            width={layout.leftEffectiveWidth}
            onCollapsedChange={layout.setLeftCollapsed}
            onWidthChange={layout.setLeftWidth}
            isPublicReview={isPublicReview}
            onCreateScene={onCreateScene}
            onCreateCategory={onCreateCategory}
            paneMenuItems={addablePaneItems}
            onOpenPane={kind => layout.openTab(kind)}
            leftTopSlotRegistry={leftTopSlots}
            serviceLogin={serviceLoginAction}
            globalSettings={globalSettingsTrigger}
            activeSceneTitle={activeSceneTitle}
          >
            {scenePanelContent}
          </WorkspaceLeftNav>
        )}
        <main className="workspace-core">
          {drawerLayout && (
            <div className="workspace-mobile-bar">
              <ToolButton
                label="切换场景"
                icon={navigation ? 'X' : 'Menu'}
                onClick={toggleScenePanel}
                aria-haspopup="dialog"
                aria-expanded={navigation}
              />
              <h1 className="workspace-title" title={title}>{title}</h1>
              {!isPublicReview && globalSettingsTrigger}
            </div>
          )}
          <div className="workspace-unified-card" data-testid="workspace-unified-card">
            <section
              className="canvas-scene-slot workspace-canvas-stage"
              id="workspace-panel-canvas"
              aria-label="画布"
              data-hidden-by-right-fullscreen={!drawerLayout && layout.rightPane.fullscreen ? 'true' : undefined}
            >
              {children}
            </section>
            {!drawerLayout && !layout.canvasFullscreen && layout.rightOpen && (
              <WorkspaceRightPane
                tabs={layout.rightPane.tabs}
                activeTabId={layout.rightPane.activeTabId}
                fullscreen={layout.rightPane.fullscreen}
                width={layout.rightEffectiveWidth}
                maxWidth={layout.rightMaxWidth}
                registry={rightPaneRegistry}
                addableItems={addablePaneItems}
                onActivateTab={layout.activateTab}
                onCloseTab={onCloseRightTab}
                onOpenTab={kind => layout.openTab(kind)}
                onToggleFullscreen={layout.toggleRightFullscreen}
                onResizeWidth={layout.setActiveRightWidth}
                renderTabContent={renderRightTabContent}
              />
            )}
          </div>
          {layout.canvasFullscreen && (
            <div className="workspace-fullscreen-restore" data-testid="workspace-fullscreen-restore">
              <ToolButton
                size={16}
                label="退出全屏画布"
                icon="PanelLeftOpen"
                className="workspace-fullscreen-restore-btn"
                onClick={layout.exitCanvasFullscreen}
              />
            </div>
          )}
          {companionOverlay}
          {drawerLayout && (
            <Drawer
              isOpen={navigation}
              onOpenChange={setNavigation}
              side="start"
              label="场景"
              padding={0}
              className="workspace-glass workspace-drawer"
            >
              <PanelShell
                className="workspace-scene-drawer-content"
                header={<PanelHeader title="场景" onClose={() => setNavigation(false)} />}
                data-design-empty-state={scenesEmpty || undefined}
              >
                {scenePanelContent}
              </PanelShell>
            </Drawer>
          )}
          {drawerLayout && hasInspector && (
            <Drawer
              isOpen={inspectorOpen}
              onOpenChange={setInspectorOpen}
              side="end"
              label="检查器"
              padding={0}
              className="workspace-glass workspace-drawer workspace-review-drawer"
            >
              <PanelClose.Provider value={inspectorClose}>{inspector}</PanelClose.Provider>
            </Drawer>
          )}
        </main>
      </div>
      <StatusBar
        connected={connected}
        hasAgents={hasAgents}
        agents={agents}
        registry={slots}
        message={statusToast}
        showConnectionStatus
        hidden={layout.canvasFullscreen}
      />
      {drawerLayout && (
        <WorkspaceChangeSheetLayer
          show={canManageChanges && changeSheetOpen}
          {...changeSheetProps}
        />
      )}
      {overlaysFooter}
      <LiquidGlassDefs />
    </div>
  );
}
