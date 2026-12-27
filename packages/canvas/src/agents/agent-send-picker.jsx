import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { filterOnlineBots, normalizeBotDescriptors } from './agent-launch-model.mjs';
import { formatAgentSessionLabels } from './agent-target.mjs';
import { buildSelectedBotDisplayAgent } from './companion-inline-error';
import { AgentPickerPopover } from './agent-picker-popover';
import { triggerAgentTitlesRefresh } from './agent-status-pill';

/**
 * 发送入口（评论框、属性检查器、修改单底栏）统一锚定轻量悬浮选择器：
 * - 已有在线会话时：悬停（150ms）/ 右击展开「已连接会话」视图，可点选切换/直发或原地切至「新建连接会话」；
 * - 未关联场景按 Enter / 点击发送时：由父级受控打开，默认直接展开极简深色两栏「选 Agent + 模型 + 思考深度 + 确认发送」视图，
 *   若其他场景已有在线会话则提供「或发给已有会话」次级切换入口；
 * - 按 Esc 或点击画布空白关闭时保留输入文字并归还焦点。
 */
export function AgentSendPicker({
  agents = [],
  targetAgent = null,
  canSend = false,
  placement = 'above',
  alignment = 'end',
  open: controlledOpen,
  onOpenChange = null,
  view: controlledView,
  onViewChange = null,
  focusNonce = 0,
  preventAnchorCloseOnClick = false,
  trapOutsideClick = false,
  launchState = null,
  currentGroupId = null,
  currentGroupTitle = null,
  storage = null,
  confirmLabel = '新建并发送',
  onEscapeClose = null,
  onOutsideClose = null,
  onSelectAgent = null,
  onSendToAgent = null,
  onConfirmLaunch = null,
  onCreateSession = null,
  children,
}) {
  const [internalOpen, setInternalOpen] = useState(false);
  const [internalView, setInternalView] = useState('sessions');
  const [fromSessions, setFromSessions] = useState(false);
  const isControlledOpen = controlledOpen !== undefined;
  const isControlledView = controlledView !== undefined;
  const open = isControlledOpen ? Boolean(controlledOpen) : internalOpen;
  const view = isControlledView ? controlledView : internalView;

  const setOpen = useCallback(next => {
    if (!next) openedByHoverRef.current = false;
    if (!isControlledOpen) setInternalOpen(next);
    onOpenChange?.(next);
  }, [isControlledOpen, onOpenChange]);

  const setView = useCallback(next => {
    if (!isControlledView) setInternalView(next);
    onViewChange?.(next);
  }, [isControlledView, onViewChange]);

  const rootRef = useRef(null);
  const hoverTimerRef = useRef(null);
  const leaveTimerRef = useRef(null);
  const openedByHoverRef = useRef(false);

  const wakeableAgents = useMemo(
    () => formatAgentSessionLabels(agents).filter(agent => agent.canWake),
    [agents],
  );
  const hasWakeable = wakeableAgents.length > 0;
  const hasOnlineBots = useMemo(
    () => filterOnlineBots(normalizeBotDescriptors(launchState?.bots)).length > 0,
    [launchState?.bots],
  );
  const hasUnifiedTargets = hasWakeable || hasOnlineBots;
  const canCreate = Boolean(launchState?.available && (onConfirmLaunch || onCreateSession));
  const hasAnyCapability = hasUnifiedTargets || canCreate;

  const clearTimers = () => {
    if (hoverTimerRef.current) {
      clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
    if (leaveTimerRef.current) {
      clearTimeout(leaveTimerRef.current);
      leaveTimerRef.current = null;
    }
  };

  useEffect(() => {
    if (!hasAnyCapability && open) {
      clearTimers();
      setOpen(false);
    }
  }, [hasAnyCapability, open, setOpen]);

  useEffect(() => {
    if (!open) openedByHoverRef.current = false;
  }, [open]);

  useEffect(() => () => clearTimers(), []);

  if (!hasAnyCapability) {
    return children;
  }

  const openSessionsMenu = ({ byHover = false } = {}) => {
    openedByHoverRef.current = byHover;
    setFromSessions(false);
    setView('sessions');
    setOpen(true);
    if (hasWakeable) triggerAgentTitlesRefresh();
  };

  const handleMouseEnter = () => {
    clearTimers();
    if (open || !hasUnifiedTargets) return;
    hoverTimerRef.current = setTimeout(() => {
      hoverTimerRef.current = null;
      openSessionsMenu({ byHover: true });
    }, 150);
  };

  const handlePopoverMouseEnter = () => {
    clearTimers();
  };

  const handleMouseLeave = () => {
    clearTimers();
    if (!open || !openedByHoverRef.current || view === 'create') return;
    leaveTimerRef.current = setTimeout(() => {
      leaveTimerRef.current = null;
      setOpen(false);
    }, 150);
  };

  const handleContextMenu = event => {
    if (!hasUnifiedTargets && !canCreate) return;
    event.preventDefault();
    event.stopPropagation();
    clearTimers();
    openedByHoverRef.current = false;
    setFromSessions(false);
    setView(hasUnifiedTargets ? 'sessions' : 'create');
    setOpen(true);
  };

  const handleViewSwitch = nextView => {
    clearTimers();
    openedByHoverRef.current = false;
    if (nextView === 'create') {
      if (!launchState?.available && onCreateSession) {
        setOpen(false);
        onCreateSession();
        return;
      }
      setFromSessions(view === 'sessions');
    } else {
      setFromSessions(false);
    }
    setView(nextView);
  };

  return (
    <span
      ref={rootRef}
      className="agent-send-picker-anchor"
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      onContextMenu={handleContextMenu}
      onClick={() => {
        clearTimers();
        if (!preventAnchorCloseOnClick) setOpen(false);
      }}
    >
      {children}
      <AgentPickerPopover
        open={open}
        anchorRef={rootRef}
        placement={placement}
        alignment={alignment}
        testId="agent-send-picker"
        focusNonce={focusNonce}
        trapOutsideClick={trapOutsideClick && (view === 'create' || !openedByHoverRef.current)}
        view={view}
        onViewChange={handleViewSwitch}
        fromSessions={fromSessions}
        allowSessionSwitch={hasUnifiedTargets}
        launchState={launchState}
        agents={wakeableAgents}
        selectedAgentId={targetAgent?.kind === 'bot' ? null : (targetAgent?.agentId ?? null)}
        selectedBotId={targetAgent?.kind === 'bot' ? (targetAgent.botId ?? targetAgent.agentId ?? null) : null}
        currentGroupId={currentGroupId}
        currentGroupTitle={currentGroupTitle}
        storage={storage}
        confirmLabel={confirmLabel}
        canCreate={canCreate}
        sessionItemTestId="agent-send-option"
        createTriggerTestId="agent-send-create-session"
        onMouseEnter={handlePopoverMouseEnter}
        onMouseLeave={handleMouseLeave}
        onSelectBot={bot => {
          clearTimers();
          setOpen(false);
          const botTarget = buildSelectedBotDisplayAgent(bot);
          if (!botTarget) return;
          if (canSend && onSendToAgent) onSendToAgent(botTarget);
          else onSelectAgent?.(botTarget);
        }}
        onSelectSession={agent => {
          clearTimers();
          setOpen(false);
          if (canSend && onSendToAgent) onSendToAgent(agent);
          else onSelectAgent?.(agent);
        }}
        onConfirmLaunch={onConfirmLaunch}
        onClose={() => {
          clearTimers();
          setOpen(false);
        }}
        onEscapeClose={onEscapeClose}
        onOutsideClose={onOutsideClose}
      />
    </span>
  );
}
