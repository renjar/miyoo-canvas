import React, { useMemo, useRef, useState } from 'react';
import { CompanionCapsule } from '../agents/companion-capsule';
import { buildSelectedBotDisplayAgent, launchPendingConfigIfNeeded, resolveSubmitOutcome, useDefaultBotTarget } from '../agents/companion-inline-error';
import { shouldPromptAgentPickOnSubmit } from '../agents/companion-entry-model.mjs';
import { resolveInitialPickerView } from '../agents/agent-launch-model.mjs';
import { Button } from '../ui/controls';
import { Glyph } from '../ui/icons';
import { REQUIREMENT_BOARD_PROMPTS } from './requirement-board-model.mjs';

const EMPTY = Object.freeze([]);

/**
 * 需求看板空态引导：复用 CompanionCapsule 对话入口 + 2 个快捷生成芯片 + 「手动新建概览」兜底。
 */
export function RequirementBoardEmpty({
  isPublicReview = false,
  canCollaborateAgent = false,
  agents = EMPTY,
  targetAgent = null,
  launchState = null,
  sceneId = null,
  sceneTitle = '',
  storage = null,
  selectedBot: controlledSelectedBot = undefined,
  onSelectBot = null,
  onSelectSession = null,
  onConfirmLaunch = null,
  onSubmitPrompt = null,
  onManualCreate = null,
}) {
  const [text, setText] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState(null);
  const [agentPickerOpen, setAgentPickerOpen] = useState(false);
  const [agentPickerView, setAgentPickerView] = useState('sessions');
  const [pendingLaunchConfig, setPendingLaunchConfig] = useState(null);
  const [selectedBot, setSelectedBot] = useState(null);
  const [preferSessionTarget, setPreferSessionTarget] = useState(false);
  const [hasPendingSubmit, setHasPendingSubmit] = useState(false);
  const pendingSubmitRef = useRef(null);
  const lastFailedSubmitRef = useRef(null);

  const localOrControlledBot = controlledSelectedBot !== undefined ? controlledSelectedBot : selectedBot;
  const activeSelectedBot = useDefaultBotTarget({
    canCollaborateAgent,
    isPublicReview,
    hasSessionTarget: preferSessionTarget || Boolean(targetAgent?.agentId && !targetAgent?.isBot),
    selectedBot: localOrControlledBot,
    launchState,
    storage,
  });

  const effectiveTargetAgent = useMemo(
    () => (activeSelectedBot ?? targetAgent ?? null),
    [activeSelectedBot, targetAgent],
  );

  const sceneSessions = useMemo(() => {
    if (!sceneId || String(sceneId).startsWith(':')) return agents;
    const bound = agents.filter(item => Array.isArray(item?.groupIds) && item.groupIds.includes(sceneId));
    return bound.length > 0 ? bound : agents;
  }, [agents, sceneId]);

  async function handleSubmit(rawValue = text, overrideOptions = null) {
    const trimmed = String(rawValue ?? '').trim();
    if (!trimmed || submitting || !canCollaborateAgent) return;
    setSubmitError(null);
    const hasExplicitTarget = Boolean(overrideOptions?.targetAgentId);
    if (!hasExplicitTarget && pendingLaunchConfig && onConfirmLaunch) {
      setSubmitting(true);
      try {
        const res = await launchPendingConfigIfNeeded({ pendingLaunchConfig, onConfirmLaunch, onError: err => setSubmitError(err) });
        if (!res?.ok) return;
        const launchedId = res.agentId ?? res.agent?.agentId ?? res.session?.agentId ?? null;
        setPendingLaunchConfig(null);
        setPreferSessionTarget(true);
        setSelectedBot(null);
        return handleSubmit(trimmed, { targetAgentId: launchedId });
      } finally {
        setSubmitting(false);
      }
    }
    if (!hasExplicitTarget && shouldPromptAgentPickOnSubmit({ targetAgent: effectiveTargetAgent, agents, sceneSessions })) {
      pendingSubmitRef.current = trimmed;
      setHasPendingSubmit(true);
      setAgentPickerView(resolveInitialPickerView({ agents, sceneSessions, launchState }));
      setAgentPickerOpen(true);
      return;
    }
    setSubmitting(true);
    try {
      const outcome = await resolveSubmitOutcome(() => onSubmitPrompt?.({
        text: trimmed,
        targetAgentId: overrideOptions?.targetAgentId ?? effectiveTargetAgent?.agentId ?? null,
        onError: err => setSubmitError(err),
      }));
      if (outcome.ok) {
        lastFailedSubmitRef.current = null;
        setText('');
        setSubmitError(null);
      } else {
        lastFailedSubmitRef.current = { value: trimmed, options: overrideOptions };
        if (outcome.error) setSubmitError(outcome.error);
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="req-board-empty" data-testid="req-board-empty">
      <div className="req-board-empty-head">
        <Glyph name="FileText" size={28} />
        <h3 className="req-board-empty-title">暂无需求看板</h3>
        <p className="req-board-empty-desc">
          {isPublicReview ? '当前项目尚未发布需求看板内容。' : '通过关联 Agent 自动汇总需求与数据，或手动创建初版概览。'}
        </p>
      </div>

      {!isPublicReview && canCollaborateAgent && (
        <>
          <div className="req-board-empty-composer ui-glass" data-testid="req-board-empty-composer">
            <CompanionCapsule
              text={text}
              onChangeText={next => { setText(next); if (submitError) setSubmitError(null); }}
              placeholder="输入需求文档位置或一句话说明，回车生成"
              submitting={submitting}
              canSubmit={!submitting && Boolean(text.trim())}
              selectedSkills={EMPTY}
              selectedMcps={EMPTY}
              selectedSlashIds={new Set()}
              skills={EMPTY}
              mcps={EMPTY}
              slashCandidates={null}
              agents={agents}
              sceneSessions={sceneSessions}
              targetAgent={effectiveTargetAgent}
              selectedBotId={activeSelectedBot?.botId ?? null}
              launchState={launchState}
              sceneId={sceneId}
              sceneTitle={sceneTitle}
              storage={storage}
              activeDraftId="requirement-board-empty"
              autoFocus={false}
              agentPickerOpen={agentPickerOpen}
              agentPickerView={agentPickerView}
              hasPendingSubmit={hasPendingSubmit}
              selectedLaunchConfig={pendingLaunchConfig}
              onAgentPickerViewChange={setAgentPickerView}
              onAgentPickerOpenChange={setAgentPickerOpen}
              onSelectionChange={setPendingLaunchConfig}
              onSelectBot={bot => {
                const normalizedBot = buildSelectedBotDisplayAgent(bot);
                setPendingLaunchConfig(null);
                setPreferSessionTarget(false);
                setSelectedBot(normalizedBot);
                onSelectBot?.(bot);
                const pending = pendingSubmitRef.current;
                pendingSubmitRef.current = null;
                setHasPendingSubmit(false);
                if (pending !== null && normalizedBot?.agentId) void handleSubmit(pending, { targetAgentId: normalizedBot.agentId });
              }}
              onSelectSession={agent => {
                setPendingLaunchConfig(null);
                setPreferSessionTarget(true);
                setSelectedBot(null);
                onSelectSession?.(agent);
                const pending = pendingSubmitRef.current;
                pendingSubmitRef.current = null;
                setHasPendingSubmit(false);
                if (pending !== null) void handleSubmit(pending, { targetAgentId: agent?.agentId ?? null });
              }}
              onConfirmLaunch={onConfirmLaunch ? async cfg => {
                const pending = pendingSubmitRef.current;
                const res = await onConfirmLaunch(cfg);
                if (res?.ok) { setPreferSessionTarget(true); setSelectedBot(null); }
                if (res?.ok && pending !== null) {
                  pendingSubmitRef.current = null;
                  setHasPendingSubmit(false);
                  const launchedId = res.agentId ?? res.agent?.agentId ?? res.session?.agentId ?? null;
                  void handleSubmit(pending, { targetAgentId: launchedId });
                }
                return res;
              } : null}
              onSubmit={val => { void handleSubmit(val); }}
              submitError={submitError?.message || ''}
              submitErrorCode={submitError?.code ?? null}
              onRetrySubmit={() => {
                const last = lastFailedSubmitRef.current;
                void handleSubmit(last?.value ?? text, last?.options ?? null);
              }}
              onClearSubmitError={() => { lastFailedSubmitRef.current = null; setSubmitError(null); }}
            />
          </div>
          <div className="req-board-empty-chips">
            <button
              type="button"
              className="req-board-chip-btn"
              data-testid="req-empty-chip-overview"
              onClick={() => void handleSubmit(REQUIREMENT_BOARD_PROMPTS.generateOverview)}
            >
              <Glyph name="Sparkles" size={14} />
              <span>从项目需求文档生成需求概览</span>
            </button>
            <button
              type="button"
              className="req-board-chip-btn"
              data-testid="req-empty-chip-metrics"
              onClick={() => void handleSubmit(REQUIREMENT_BOARD_PROMPTS.fetchMetrics)}
            >
              <Glyph name="BarChart3" size={14} />
              <span>拉取迭代基线与数据对比</span>
            </button>
          </div>
        </>
      )}

      {!isPublicReview && typeof onManualCreate === 'function' && (
        <Button
          size="sm"
          variant="secondary"
          data-testid="req-empty-manual-create"
          label="手动新建概览"
          icon={<Glyph name="Pencil" size={14} />}
          onClick={onManualCreate}
        />
      )}
    </div>
  );
}
