import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Divider,
  DropdownMenu,
  IconButton,
  SideNav,
  SideNavCollapseButton,
  SideNavHeading,
  SideNavItem,
  SideNavSection,
  Tooltip,
} from '../ui/controls';
import { Glyph } from '../ui/icons';
import { PanelShell } from '../ui';
import { useEscapeDismiss } from '../ui/use-overlay-dismiss';
import { LeftTopSlot } from './workspace-slots';
import { ThemeToggle } from './theme-toggle';
import { projectUrl } from '../canvas/project-path.mjs';
import {
  LEFT_DEFAULT_WIDTH,
  LEFT_RAIL_WIDTH,
  normalizeLeftBaseWidth,
  resolveLeftBounds,
} from './workspace-layout-model.mjs';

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
 * 48px 窄条收起态的「场景」图标触发器与悬停悬浮场景菜单：
 * - 通过 Portal 挂载到 body 避开 SideNav overflow: hidden 裁切；
 * - 留出短延迟与左桥接区保证指针从窄条平滑移入菜单可点击，离开或按 Esc 自动收起。
 */
function CollapsedSceneRail({ activeSceneTitle = '场景', children }) {
  const [flyoutOpen, setFlyoutOpen] = useState(false);
  const [flyoutPos, setFlyoutPos] = useState({ x: 56, y: 84 });
  const regionRef = useRef(null);
  const triggerRef = useRef(null);
  const flyoutRef = useRef(null);
  const closeTimerRef = useRef(null);

  const clearCloseTimer = useCallback(() => {
    if (closeTimerRef.current != null) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  const syncFlyoutPos = useCallback(() => {
    const triggerEl = triggerRef.current;
    if (!triggerEl || typeof triggerEl.getBoundingClientRect !== 'function') return;
    const rect = triggerEl.getBoundingClientRect();
    const shellRect = triggerEl.closest?.('.workspace-left-shell')?.getBoundingClientRect?.();
    const x = Math.round((shellRect ? shellRect.right : rect.right) + 8);
    const y = Math.max(8, Math.round(rect.top - 4));
    setFlyoutPos(prev => (prev.x === x && prev.y === y ? prev : { x, y }));
  }, []);

  const openFlyout = useCallback(() => {
    clearCloseTimer();
    syncFlyoutPos();
    setFlyoutOpen(true);
  }, [clearCloseTimer, syncFlyoutPos]);

  const scheduleClose = useCallback(() => {
    clearCloseTimer();
    closeTimerRef.current = setTimeout(() => {
      closeTimerRef.current = null;
      setFlyoutOpen(false);
    }, 150);
  }, [clearCloseTimer]);

  useEffect(() => () => clearCloseTimer(), [clearCloseTimer]);

  useEffect(() => {
    if (!flyoutOpen || typeof window === 'undefined') return undefined;
    const onResize = () => syncFlyoutPos();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [flyoutOpen, syncFlyoutPos]);

  useEscapeDismiss({
    active: flyoutOpen,
    capture: true,
    shouldIgnore: event => Boolean(event.defaultPrevented || document.querySelector('dialog[open], [popover]:popover-open')),
    onEscape: event => {
      event.preventDefault();
      clearCloseTimer();
      setFlyoutOpen(false);
      triggerRef.current?.focus?.();
    },
  });

  const handleBlur = useCallback(event => {
    const next = event.relatedTarget;
    if (regionRef.current?.contains?.(next) || flyoutRef.current?.contains?.(next)) return;
    clearCloseTimer();
    setFlyoutOpen(false);
  }, [clearCloseTimer]);

  const flyoutNode = flyoutOpen ? (
    <div
      ref={flyoutRef}
      id="workspace-rail-scenes-flyout"
      className="workspace-rail-scenes-flyout"
      data-testid="rail-scenes-flyout"
      role="region"
      aria-label="场景菜单"
      style={{ '--rail-flyout-x': `${flyoutPos.x}px`, '--rail-flyout-y': `${flyoutPos.y}px` }}
      onPointerEnter={clearCloseTimer}
      onPointerLeave={event => {
        if (event.pointerType === 'mouse') scheduleClose();
      }}
      onBlur={handleBlur}
      onClick={event => {
        if (event.target?.closest?.('.bm-item')) {
          clearCloseTimer();
          setFlyoutOpen(false);
        }
      }}
    >
      <PanelShell className="workspace-rail-scenes-surface">
        {children}
      </PanelShell>
    </div>
  ) : null;

  const triggerButton = (
    <IconButton
      ref={triggerRef}
      size="sm"
      variant="ghost"
      className="workspace-rail-scene-trigger"
      data-testid="rail-scenes-trigger"
      label="场景列表"
      aria-expanded={flyoutOpen}
      aria-controls="workspace-rail-scenes-flyout"
      icon={<Glyph name="Layers" size={16} />}
      onPointerEnter={event => {
        if (event.pointerType === 'mouse' && event.buttons === 0) openFlyout();
      }}
      onFocus={openFlyout}
      onClick={() => {
        clearCloseTimer();
        if (flyoutOpen) {
          setFlyoutOpen(false);
        } else {
          syncFlyoutPos();
          setFlyoutOpen(true);
        }
      }}
    />
  );

  return (
    <div
      ref={regionRef}
      className="workspace-rail-scene-region"
      onPointerLeave={event => {
        if (event.pointerType === 'mouse') scheduleClose();
      }}
      onBlur={handleBlur}
    >
      {flyoutOpen ? triggerButton : (
        <Tooltip content={`场景 · ${activeSceneTitle}`} placement="after" alignment="center" hasHoverIndication={false}>
          {triggerButton}
        </Tooltip>
      )}
      {flyoutNode && (typeof document !== 'undefined' && typeof createPortal === 'function'
        ? createPortal(flyoutNode, document.body)
        : flyoutNode)}
    </div>
  );
}

/**
 * 项目图标渲染：支持 url / asset / emoji，加载失败或无图标时自动回退干净的圆角首字徽标。
 */
export function ProjectIconBadge({ title = '', projectIcon = null, rail = false }) {
  const [failedSrc, setFailedSrc] = useState(null);
  const rawSrc = (projectIcon?.kind === 'url' || projectIcon?.kind === 'asset')
    ? (typeof projectIcon.url === 'string' && projectIcon.url.trim()
      ? projectIcon.url.trim()
      : (projectIcon.kind === 'asset' ? projectUrl('/api/project-icon') : null))
    : null;
  const showImage = Boolean(rawSrc && failedSrc !== rawSrc);
  const sizeClass = rail ? 'workspace-left-project-icon--rail' : '';
  const badgeSizeClass = rail ? 'workspace-left-project-badge--rail' : '';

  if (showImage) {
    return (
      <img
        className={['workspace-left-project-icon', sizeClass].filter(Boolean).join(' ')}
        data-testid={rail ? 'left-nav-project-icon-rail' : 'left-nav-project-icon'}
        src={rawSrc}
        alt=""
        aria-hidden="true"
        referrerPolicy="no-referrer"
        decoding="async"
        onError={() => setFailedSrc(rawSrc)}
      />
    );
  }
  if (projectIcon?.kind === 'emoji' && typeof projectIcon.value === 'string' && projectIcon.value.trim()) {
    return (
      <span
        className={['workspace-left-project-badge', badgeSizeClass].filter(Boolean).join(' ')}
        data-kind="emoji"
        data-testid={rail ? 'left-nav-project-icon-rail' : 'left-nav-project-icon'}
        aria-hidden="true"
      >
        {projectIcon.value.trim()}
      </span>
    );
  }
  const initial = typeof title === 'string' && title.trim() ? title.trim().slice(0, 1) : '?';
  return (
    <span
      className={['workspace-left-project-badge', badgeSizeClass].filter(Boolean).join(' ')}
      data-kind="initial"
      data-testid={rail ? 'left-nav-project-badge-rail' : 'left-nav-project-badge'}
      aria-hidden="true"
    >
      {initial}
    </span>
  );
}

/**
 * 上块左栏固定贴边导航（对齐 Astryx 官方 shell-side-nav 模板，复用 SideNav + SideNavHeading + SideNavSection + SideNavItem + SideNavCollapseButton + Divider）：
 * - header：项目图标 + SideNavHeading 项目标题，不放折叠按钮；
 * - topContent：SideNavSection（isHeaderHidden）下原生 SideNavItem「新建」入口 + topSlot + Divider（公网评审模式隐藏）；
 * - children：场景列表（窄条态悬停「场景」图标呼出悬浮场景菜单）；
 * - footerIcons：服务登录 / 主题切换 + SideNavCollapseButton（公网评审模式裁剪本地工具）；
 * - 宽度：随 --ui-font-scale 自适应缩放，拖拽后按字号归一化记忆，双击拖拽线恢复默认自适应宽度。
 */
export function WorkspaceLeftNav({
  title,
  projectIcon = null,
  collapsed = false,
  width = LEFT_DEFAULT_WIDTH,
  fontScale = 1,
  baseWidth = null,
  onCollapsedChange,
  onWidthChange,
  onResetWidth = null,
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
  const effectiveBaseWidth = baseWidth ?? normalizeLeftBaseWidth(width, fontScale);
  const leftBounds = resolveLeftBounds(fontScale);
  const renderedWidth = collapsed ? leftBounds.railWidth : Math.round(effectiveBaseWidth * leftBounds.fontScale);
  const leftWidthCssVar = collapsed
    ? `calc(${LEFT_RAIL_WIDTH}px * var(--ui-font-scale, 1))`
    : `calc(${effectiveBaseWidth}px * var(--ui-font-scale, 1))`;

  useEffect(() => {
    if (!resizing) return undefined;
    function onMove(event) {
      if (!dragRef.current) return;
      const bounds = resolveLeftBounds(fontScale);
      const delta = event.clientX - dragRef.current.startX;
      const next = Math.max(bounds.minWidth, Math.min(bounds.maxWidth, Math.round(dragRef.current.startWidth + delta)));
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
  }, [resizing, fontScale, onWidthChange]);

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
    ? (
      <div className="workspace-left-header workspace-left-header--rail" data-testid="left-nav-header">
        <span className="workspace-left-title-rail" title={title} aria-label={title}>
          <ProjectIconBadge title={title} projectIcon={projectIcon} rail />
        </span>
      </div>
    )
    : (
      <div className="workspace-left-header" data-testid="left-nav-header">
        <SideNavHeading
          heading={title}
          icon={<ProjectIconBadge title={title} projectIcon={projectIcon} />}
        />
      </div>
    );

  const topEntries = leftTopSlotRegistry?.entries?.() ?? [];
  const hasTopSlot = isPublicReview
    ? topEntries.some(entry => entry.showInPublicReview === true)
    : topEntries.length > 0;
  const quickActionsNode = (newMenuItems.length > 0 || hasTopSlot) ? (
    <>
      <SideNavSection title="快捷操作" isHeaderHidden>
        {newMenuItems.length > 0 && (
          <DropdownMenu
            placement={collapsed ? 'after' : 'below'}
            alignment="start"
            presentation="popover"
            hasChevron={false}
            menuWidth={168}
            items={newMenuItems}
            renderTrigger={props => (
              <SideNavItem
                {...props}
                className={['workspace-left-new-btn', collapsed && 'workspace-left-new-btn--rail'].filter(Boolean).join(' ')}
                data-testid="left-nav-new-btn"
                icon={<Glyph name="Plus" size={16} />}
                label="新建"
              />
            )}
          />
        )}
        {hasTopSlot && <LeftTopSlot registry={leftTopSlotRegistry} collapsed={collapsed} isPublicReview={isPublicReview} />}
      </SideNavSection>
      <Divider />
    </>
  ) : null;

  const collapseLabel = collapsed ? '展开侧边栏' : '收起侧边栏';
  const footerIconsNode = (
    <div className="workspace-left-footer-icons" data-collapsed={collapsed || undefined} data-testid="left-nav-footer-icons">
      {!isPublicReview && (
        <div className="workspace-left-footer-group">
          {globalSettings}
          {serviceLogin}
          <ThemeToggle />
        </div>
      )}
      <div className="workspace-left-footer-collapse">
        <Tooltip content={collapseLabel} placement={collapsed ? 'after' : 'above'} alignment="center" hasHoverIndication={false}>
          <SideNavCollapseButton
            collapsible={collapsibleConfig}
            label={collapseLabel}
            size="sm"
          >
            <Glyph name="PanelLeft" size={16} />
          </SideNavCollapseButton>
        </Tooltip>
      </div>
    </div>
  );

  return (
    <div
      className="workspace-left-shell"
      data-collapsed={collapsed ? 'true' : 'false'}
      data-resizing={resizing ? 'true' : undefined}
      data-public-review={isPublicReview ? 'true' : undefined}
      data-testid="workspace-left-nav"
      style={{ '--workspace-left-width': leftWidthCssVar }}
    >
      <SideNav
        header={headerNode}
        footerIcons={footerIconsNode}
        collapsible={collapsibleConfig}
        style={{ width: '100%' }}
      >
        {quickActionsNode}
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
          onDoubleClick={event => {
            event.preventDefault();
            onResetWidth?.();
          }}
          onPointerDown={event => {
            if (event.button !== 0) return;
            event.preventDefault();
            const measured = event.currentTarget?.parentElement?.getBoundingClientRect?.().width;
            dragRef.current = {
              startX: event.clientX,
              startWidth: Number.isFinite(measured) && measured > 0 ? measured : renderedWidth,
            };
            setResizing(true);
          }}
        />
      )}
    </div>
  );
}
