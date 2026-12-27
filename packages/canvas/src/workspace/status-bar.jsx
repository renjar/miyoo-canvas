import React, { useMemo, useSyncExternalStore } from 'react';
import { Glyph } from '../ui/icons';
import { Button, IconButton, StatusDot } from '../ui/controls';
import { WorkspaceSlot } from './workspace-slots';
import { Presence } from '../ui/motion';
import { Pill } from '../ui';
import { preferencesStore } from './preferences.mjs';
import { useLocalVoiceStatus } from './global-settings-runtime.mjs';

const defaultVoicePrefSnapshot = { localVoiceEnabled: true };
const subscribeVoicePref = listener => (preferencesStore ? preferencesStore.subscribe(listener) : () => {});
const getVoicePrefSnapshot = () => (preferencesStore ? preferencesStore.getSnapshot() : defaultVoicePrefSnapshot);
const getServerVoicePrefSnapshot = () => defaultVoicePrefSnapshot;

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

export function formatVoiceStatusBarSummary(voiceSummary = null, { localVoiceEnabled = true, loaded = true } = {}) {
  if (!localVoiceEnabled || !loaded || !voiceSummary || voiceSummary.isUnsupported || voiceSummary.state === 'unsupported') {
    return null;
  }
  if (voiceSummary.state === 'ready') {
    return {
      state: 'ready',
      variant: 'success',
      pulsing: false,
      text: '语音就绪',
      title: voiceSummary.detail || voiceSummary.label || '本地实时语音已就绪',
    };
  }
  if (voiceSummary.state === 'downloading') {
    const pct = Number(voiceSummary.progressPercent) || 0;
    return {
      state: 'downloading',
      variant: 'accent',
      pulsing: true,
      text: pct > 0 ? `语音模型准备中 ${pct}%` : '语音模型准备中…',
      title: voiceSummary.detail || voiceSummary.label || '正在准备本地语音模型',
    };
  }
  if (voiceSummary.state === 'partial') {
    return {
      state: 'partial',
      variant: 'warning',
      pulsing: false,
      text: '语音待补全',
      title: voiceSummary.detail || voiceSummary.label || '顺句小模型待准备',
    };
  }
  if (voiceSummary.state === 'error') {
    return {
      state: 'error',
      variant: 'error',
      pulsing: false,
      text: '语音准备失败',
      title: voiceSummary.detail || voiceSummary.label || '本地语音模型准备失败',
    };
  }
  return {
    state: 'idle',
    variant: 'neutral',
    pulsing: false,
    text: '语音待准备',
    title: voiceSummary.detail || voiceSummary.label || '本地语音模型待准备',
  };
}

/**
 * 右列极细底部实时状态栏（常驻 22px，仅占右列宽度，不横穿左栏底部）：
 * - 左段：保留扩展槽位；
 * - 右段：Agent 摘要 + 本地语音模型状态（点击直达 AI 与语音设置）+ 服务连接态（已连接 / 服务已就绪 / 服务连接中断）。
 */
export function StatusBar({
  connected = true,
  hasAgents = false,
  agents = [],
  registry = null,
  message = '',
  showConnectionStatus = true,
  isPublicReview = false,
  projectId = null,
  voiceStatus = undefined,
  onOpenVoiceSettings = null,
  hidden = false,
}) {
  const { localVoiceEnabled } = useSyncExternalStore(
    subscribeVoicePref,
    getVoicePrefSnapshot,
    getServerVoicePrefSnapshot,
  );
  const autoVoiceEnabled = Boolean(!hidden && !isPublicReview && projectId && voiceStatus === undefined && localVoiceEnabled !== false);
  const localVoiceRuntime = useLocalVoiceStatus({
    enabled: autoVoiceEnabled,
    isPublicReview: isPublicReview || !autoVoiceEnabled,
    projectId,
  });
  const derivedVoiceStatus = useMemo(
    () => (voiceStatus !== undefined
      ? voiceStatus
      : formatVoiceStatusBarSummary(localVoiceRuntime.voiceSummary, {
        localVoiceEnabled: localVoiceEnabled !== false,
        loaded: localVoiceRuntime.loaded,
      })),
    [voiceStatus, localVoiceRuntime.voiceSummary, localVoiceRuntime.loaded, localVoiceEnabled],
  );
  if (hidden) return null;
  const toast = typeof message === 'string'
    ? (message ? { text: message } : null)
    : (message?.text ? message : null);
  const agentSummary = formatAgentStatusSummary(agents);
  const voiceBadge = !isPublicReview ? derivedVoiceStatus : null;

  return (
    <footer className="workspace-statusbar" aria-label="工作区状态" data-testid="workspace-statusbar">
      <WorkspaceSlot name="status-left" registry={registry} className="workspace-status-segment workspace-status-segment--left" />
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
        {voiceBadge && (
          <button
            type="button"
            className="workspace-status-voice"
            data-testid="workspace-status-voice"
            data-voice-state={voiceBadge.state}
            data-status-priority={voiceBadge.state === 'downloading' || voiceBadge.state === 'error' ? 'normal' : 'low'}
            title={voiceBadge.title}
            onClick={() => onOpenVoiceSettings?.()}
          >
            <StatusDot
              variant={voiceBadge.variant}
              isPulsing={voiceBadge.pulsing}
              label={voiceBadge.text}
            />
            <span className="workspace-status-voice-text">{voiceBadge.text}</span>
          </button>
        )}
        {showConnectionStatus && <ConnectionStatus connected={connected} hasAgents={hasAgents || Boolean(agentSummary)} />}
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
