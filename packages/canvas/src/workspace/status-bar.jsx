import React from 'react';
import { Glyph } from '../ui/icons';
import { Button, IconButton, StatusDot } from '../ui/controls';
import { WorkspaceSlot } from './workspace-slots';
import { Presence } from '../ui/motion';
import { Pill } from '../ui';

export function ConnectionStatus({ connected, hasAgents = false }) {
  const isConnected = Boolean(connected);
  const label = !isConnected
    ? '服务连接中断'
    : (hasAgents ? '已连接' : '服务已就绪');
  return (
    <span className="workspace-status-connection" data-connected={isConnected ? 'true' : 'false'}
      role="status" aria-label={label}>
      <StatusDot variant={isConnected ? 'success' : 'error'} label={label} />
      <span className="workspace-status-label">{label}</span>
    </span>
  );
}

export function formatAgentStatusSummary(agents = []) {
  const list = Array.isArray(agents) ? agents : [];
  if (list.length === 0) return null;
  const working = list.filter(agent => agent?.status === 'working' || agent?.status === 'busy' || agent?.active);
  if (working.length > 0) {
    const names = working.map(agent => agent.displayName || agent.name || agent.agentId).filter(Boolean);
    const primary = names[0] || 'AI';
    const text = working.length === 1 ? `${primary} 正在处理…` : `${primary} 等 ${working.length} 个 AI 正在处理…`;
    return { active: true, count: working.length, text, compactText: `${working.length} 处理中` };
  }
  return {
    active: false,
    count: list.length,
    text: `${list.length} 个 Agent 在线`,
    compactText: `${list.length} 在线`,
  };
}

/**
 * 底部通栏实时状态条（常驻 28px，仅左 + 右两段，左右保留 ≥ 16px 安全间距，窄窗下低优先级文案自动省略/降级）。
 */
export function StatusBar({
  connected = true,
  hasAgents = false,
  agents = [],
  registry = null,
  message = '',
  showConnectionStatus = true,
  hidden = false,
}) {
  if (hidden) return null;
  const toast = typeof message === 'string'
    ? (message ? { text: message } : null)
    : (message?.text ? message : null);
  const agentSummary = formatAgentStatusSummary(agents);

  return (
    <footer className="workspace-statusbar" aria-label="工作区状态" data-testid="workspace-statusbar">
      <WorkspaceSlot name="status-left" registry={registry} className="workspace-status-segment workspace-status-segment--left">
        {showConnectionStatus && <ConnectionStatus connected={connected} hasAgents={hasAgents || Boolean(agentSummary)} />}
      </WorkspaceSlot>
      <WorkspaceSlot name="status-right" registry={registry} className="workspace-status-segment workspace-status-segment--right">
        {agentSummary && (
          <span className="workspace-status-agent" data-active={agentSummary.active ? 'true' : undefined}
            data-status-priority={agentSummary.active ? 'normal' : 'low'}
            title={agentSummary.text}>
            <StatusDot
              variant={agentSummary.active ? 'accent' : 'neutral'}
              isPulsing={agentSummary.active}
              label={agentSummary.text}
            />
            <span className="workspace-status-agent-text">{agentSummary.text}</span>
          </span>
        )}
      </WorkspaceSlot>
      <div className="workspace-toast-anchor" role="status" aria-live="polite" data-testid="workspace-toast-region">
        <Presence show={Boolean(toast)} as="div" motion="notice">
          {toast && (
            <Pill className="workspace-pill workspace-toast" data-testid="workspace-toast"
              data-toast-kind={toast.kind || undefined}>
              <span className="workspace-toast-text">{toast.text}</span>
              {toast.action && (
                <Button size="sm" variant="ghost" className="workspace-toast-action"
                  data-testid="workspace-toast-action"
                  isDisabled={Boolean(toast.action.disabled)}
                  onClick={toast.action.onClick}>
                  {toast.action.label}
                </Button>
              )}
              {toast.onClose && (
                <IconButton size="sm" variant="ghost" className="workspace-toast-close"
                  data-testid="workspace-toast-close"
                  label="关闭提示"
                  icon={<Glyph name="X" size={14} />}
                  onClick={toast.onClose} />
              )}
            </Pill>
          )}
        </Presence>
      </div>
    </footer>
  );
}
