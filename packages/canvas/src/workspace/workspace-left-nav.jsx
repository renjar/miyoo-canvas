import React, { useEffect, useRef, useState } from 'react';
import {
  Button,
  DropdownMenu,
  IconButton,
  SideNav,
  SideNavCollapseButton,
  SideNavHeading,
  Tooltip,
} from '../ui/controls';
import { Glyph } from '../ui/icons';
import { PanelShell } from '../ui';
import { useEscapeDismiss } from '../ui/use-overlay-dismiss';
import { LeftTopSlot } from './workspace-slots';
import { ThemeToggle } from './theme-toggle';
import { LEFT_MAX_WIDTH, LEFT_MIN_WIDTH } from './workspace-layout-model.mjs';

/**
 * 构建左栏「+ 新建」统一菜单条目：上段为场景/分组创建，下段为右栏扩展面板类型（无下段时不加分割线）。
 */
export function buildLeftNewMenuItems({
  onCreateScene = null,
  onCreateCategory = null,
  paneItems = [],
  onOpenPane = null,
} = {}) {
  const primary = [
    ...(onCreateScene ? [{ id: 'create-scene', label: '新建场景', icon: <Glyph name="Plus" />, onClick: onCreateScene }] : []),
    ...(onCreateCategory ? [{ id: 'create-category', label: '新建分组', icon: <Glyph name="Folder" />, onClick: onCreateCategory }] : []),
  ];
  const secondary = (Array.isArray(paneItems) ? paneItems : []).map(item => ({
    id: `open-pane:${item.kind ?? item.id}`,
    label: item.label,
    icon: item.icon ? <Glyph name={item.icon} /> : <Glyph name="Plus" />,
    onClick: () => {
      if (typeof item.onSelect === 'function') item.onSelect();
      else onOpenPane?.(item.paneKind ?? item.kind);
    },
  }));
  if (primary.length > 0 && secondary.length > 0) {
    return [...primary, { type: 'divider' }, ...secondary];
  }
  return [...primary, ...secondary];
}

/**
 * 48px 窄条收起态的「场景」图标触发器与悬停悬浮场景菜单，离开或按 Esc 自动收起。
 */
function CollapsedSceneRail({ activeSceneTitle = '场景', children }) {
  const [flyoutOpen, setFlyoutOpen] = useState(false);
  const regionRef = useRef(null);
  const triggerRef = useRef(null);

  useEscapeDismiss({
    active: flyoutOpen,
    capture: true,
    shouldIgnore: event => Boolean(event.defaultPrevented || document.querySelector('dialog[open], [popover]:popover-open')),
    onEscape: event => {
      event.preventDefault();
      setFlyoutOpen(false);
      triggerRef.current?.focus?.();
    },
  });

  return (
    <div
      ref={regionRef}
      className="workspace-rail-scene-region"
      onPointerLeave={event => {
        if (event.pointerType === 'mouse') setFlyoutOpen(false);
      }}
      onBlur={event => {
        if (!event.currentTarget.contains(event.relatedTarget)) setFlyoutOpen(false);
      }}
    >
      <Tooltip content={`场景 · ${activeSceneTitle}`} placement="after" alignment="center" hasHoverIndication={false}>
        <IconButton
          ref={triggerRef}
          size="sm"
          variant="ghost"
          className="workspace-rail-scene-trigger"
          data-testid="rail-scenes-trigger"
          label="场景列表"
          aria-expanded={flyoutOpen}
          aria-controls="workspace-rail-scenes-flyout"
          icon={<Glyph name="Layers" size={18} />}
          onPointerEnter={event => {
            if (event.pointerType === 'mouse' && event.buttons === 0) setFlyoutOpen(true);
          }}
          onFocus={() => setFlyoutOpen(true)}
          onClick={() => setFlyoutOpen(open => !open)}
        />
      </Tooltip>
      {flyoutOpen && (
        <div
          id="workspace-rail-scenes-flyout"
          className="workspace-rail-scenes-flyout"
          data-testid="rail-scenes-flyout"
          role="region"
          aria-label="场景菜单"
        >
          <PanelShell className="workspace-rail-scenes-surface">
            {children}
          </PanelShell>
        </div>
      )}
    </div>
  );
}

/**
 * 上块左栏固定贴边导航（复用 @astryxdesign/core SideNav + SideNavHeading + SideNavCollapseButton）：
 * - header：干净项目标题，不放折叠按钮；
 * - topContent：统一「+ 新建」主入口 + topSlot 固定扩展槽（公网评审模式隐藏）；
 * - children：场景列表（48px 窄条态悬停「场景」图标呼出悬浮场景菜单）；
 * - footerIcons：服务登录 / 主题切换 / 全局设置 + SideNavCollapseButton（公网评审模式裁剪本地工具）。
 */
export function WorkspaceLeftNav({
  title,
  collapsed = false,
  width = 228,
  onCollapsedChange,
  onWidthChange,
  isPublicReview = false,
  onCreateScene = null,
  onCreateCategory = null,
  paneMenuItems = [],
  onOpenPane = null,
  leftTopSlotRegistry = null,
  serviceLogin = null,
  globalSettings = null,
  activeSceneTitle = '场景',
  children,
}) {
  const [resizing, setResizing] = useState(false);
  const dragRef = useRef(null);

  useEffect(() => {
    if (!resizing) return undefined;
    function onMove(event) {
      if (!dragRef.current) return;
      const delta = event.clientX - dragRef.current.startX;
      const next = Math.max(LEFT_MIN_WIDTH, Math.min(LEFT_MAX_WIDTH, Math.round(dragRef.current.startWidth + delta)));
      onWidthChange?.(next);
    }
    function onUp() {
      dragRef.current = null;
      setResizing(false);
    }
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [resizing, onWidthChange]);

  const newMenuItems = isPublicReview
    ? []
    : buildLeftNewMenuItems({
      onCreateScene,
      onCreateCategory,
      paneItems: paneMenuItems,
      onOpenPane,
    });

  const collapsibleConfig = {
    isCollapsed: collapsed,
    onCollapsedChange: next => onCollapsedChange?.(Boolean(next)),
    hasButton: false,
  };

  const headerNode = collapsed
    ? <span className="workspace-left-title-rail" title={title} aria-label={title}>{title.slice(0, 1)}</span>
    : <SideNavHeading heading={title} />;

  const hasTopSlot = !isPublicReview && Boolean(leftTopSlotRegistry?.has?.());
  const topContentNode = !isPublicReview && (newMenuItems.length > 0 || hasTopSlot) ? (
    <div className="workspace-left-top" data-collapsed={collapsed || undefined}>
      {newMenuItems.length > 0 && (
        <DropdownMenu
          placement={collapsed ? 'after' : 'below'}
          alignment="start"
          presentation="popover"
          hasChevron={false}
          menuWidth={168}
          items={newMenuItems}
          renderTrigger={props => (collapsed ? (
            <Tooltip content="新建" placement="after" alignment="center" hasHoverIndication={false}>
              <IconButton
                {...props}
                size="sm"
                variant="ghost"
                className="workspace-left-new-btn workspace-left-new-btn--rail"
                data-testid="left-nav-new-btn"
                label="新建"
                icon={<Glyph name="Plus" size={16} />}
              />
            </Tooltip>
          ) : (
            <Button
              {...props}
              size="sm"
              variant="secondary"
              width="100%"
              className="workspace-left-new-btn"
              data-testid="left-nav-new-btn"
              icon={<Glyph name="Plus" size={14} />}
              label="新建"
            />
          ))}
        />
      )}
      <LeftTopSlot registry={leftTopSlotRegistry} collapsed={collapsed} />
    </div>
  ) : null;

  const footerIconsNode = (
    <div className="workspace-left-footer-icons" data-collapsed={collapsed || undefined} data-testid="left-nav-footer-icons">
      {!isPublicReview && serviceLogin}
      {!isPublicReview && <ThemeToggle />}
      {!isPublicReview && globalSettings}
      <SideNavCollapseButton
        collapsible={collapsibleConfig}
        label={collapsed ? '展开侧边栏' : '收起侧边栏'}
        size="sm"
      />
    </div>
  );

  return (
    <div
      className="workspace-left-shell"
      data-collapsed={collapsed ? 'true' : 'false'}
      data-resizing={resizing ? 'true' : undefined}
      data-public-review={isPublicReview ? 'true' : undefined}
      data-testid="workspace-left-nav"
      style={{ '--workspace-left-width': `${collapsed ? 48 : width}px` }}
    >
      <SideNav
        header={headerNode}
        topContent={topContentNode}
        footerIcons={footerIconsNode}
        collapsible={collapsibleConfig}
      >
        {collapsed ? (
          <CollapsedSceneRail activeSceneTitle={activeSceneTitle}>
            {children}
          </CollapsedSceneRail>
        ) : (
          <div className="workspace-left-scenes" data-testid="workspace-left-scenes">
            {children}
          </div>
        )}
      </SideNav>
      {!collapsed && onWidthChange && (
        <div
          className="workspace-left-resizer"
          role="separator"
          aria-orientation="vertical"
          aria-label="调整左侧导航宽度"
          onPointerDown={event => {
            if (event.button !== 0) return;
            event.preventDefault();
            dragRef.current = { startX: event.clientX, startWidth: width };
            setResizing(true);
          }}
        />
      )}
    </div>
  );
}
