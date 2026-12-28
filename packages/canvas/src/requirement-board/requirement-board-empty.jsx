import React, { useCallback, useMemo, useRef, useState } from 'react';
import { CompanionCapsule } from '../agents/companion-capsule';
import {
  buildPendingLaunchDisplayAgent,
  buildSelectedBotDisplayAgent,
  launchPendingConfigIfNeeded,
  resolveSubmitOutcome,
  useDefaultBotTarget,
} from '../agents/companion-inline-error';
import { COMPANION_ANCHOR_KINDS, shouldPromptAgentPickOnSubmit } from '../agents/companion-entry-model.mjs';
import { isSameLaunchConfig, resolveInitialPickerView } from '../agents/agent-launch-model.mjs';
import { Button } from '../ui/controls';
import { REQUIREMENT_BOARD_PROMPTS } from './requirement-board-model.mjs';

const EMPTY = Object.freeze([]);

/**
 * 需求看板空态引导：克制留白，复用 CompanionCapsule + 纯文字快捷建议 + 手动新建兜底。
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
  onNotify = null,
}) {
  const [text, setText] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState(null);
  const [submittedPrompt, setSubmittedPrompt] = useState(false);
  const [agentPickerOpen, setAgentPickerOpen] = useState(false);
  const [agentPickerView, setAgentPickerView] = useState('sessions');
  const [pendingLaunchConfig, setPendingLaunchConfig] = useState(null);
  const [selectedBot, setSelectedBot] = useState(null);
  const [preferSessionTarget, setPreferSessionTarget] = useState(false);
  const [hasPendingSubmit, setHasPendingSubmit] = useState(false);
  const pendingSubmitRef = useRef(null);
  const lastFailedSubmitRef = useRef(null);

  const isBotControlled = controlledSelectedBot !== undefined;
  const { defaultBot, onlineBotCount } = useDefaultBotTarget({
    launchState,
    storage,
    sceneId,
    enabled: !isBotControlled,
  });
  const activeSelectedBot = pendingLaunchConfig?.agent
    ? null
    : (isBotControlled ? controlledSelectedBot : (preferSessionTarget ? null : (selectedBot ?? (targetAgent?.kind === 'bot' ? targetAgent : defaultBot))));
  const effectiveTargetAgent = pendingLaunchConfig?.agent
    ? buildPendingLaunchDisplayAgent(pendingLaunchConfig, launchState)
    : (activeSelectedBot ?? targetAgent);

  const sceneSessions = useMemo(() => {
    if (!sceneId || String(sceneId).startsWith(':')) return agents;
    const bound = agents.filter(item => Array.isArray(item?.groupIds) && item.groupIds.includes(sceneId));
    return bound.length ? bound : agents;
  }, [agents, sceneId]);

  const handleAgentPickerOpenChange = useCallback(nextOpen => {
    const isOpen = Boolean(nextOpen);
    if (!isOpen) {
      pendingSubmitRef.current = null;
      setHasPendingSubmit(false);
    } else {
      setAgentPickerView(resolveInitialPickerView({
        agents,
        launchAvailable: Boolean(launchState?.available),
        pendingLaunchConfig,
        hasBots: onlineBotCount > 0,
      }));
    }
    setAgentPickerOpen(isOpen);
  }, [agents, launchState?.available, onlineBotCount, pendingLaunchConfig]);

  const handleAgentPickerViewChange = useCallback(nextView => {
    if (nextView === 'sessions') setPendingLaunchConfig(null);
    setAgentPickerView(nextView);
  }, []);

  const handleLaunchSelectionChange = useCallback(cfg => {
    if (!cfg?.agent) return;
    setPreferSessionTarget(true);
    setSelectedBot(null);
    setPendingLaunchConfig(prev => (isSameLaunchConfig(prev, cfg) ? prev : cfg));
  }, []);

  const handleSubmit = async (submittedValue = text, options = null) => {
    const resolvedText = String(submittedValue ?? text ?? '').trim();
    if (submitting || !resolvedText || !canCollaborateAgent || !onSubmitPrompt) return;
    let overrideAgentId = options?.targetAgentId ?? null;
    const effectiveTarget = overrideAgentId ? { agentId: overrideAgentId } : (activeSelectedBot ?? targetAgent);
    if (!overrideAgentId && pendingLaunchConfig?.agent && onConfirmLaunch) {
      setSubmitting(true);
      setSubmitError(null);
      try {
        const launched = await launchPendingConfigIfNeeded({
          pendingLaunchConfig,
          onConfirmLaunch,
          groupId: sceneId,
          groupTitle: sceneTitle,
        });
        if (!launched.ok) {
          lastFailedSubmitRef.current = { value: resolvedText, options };
          setSubmitError({ message: launched.message, code: launched.code });
          setSubmitting(false);
          return;
        }
        overrideAgentId = launched.agentId;
        setPendingLaunchConfig(null);
        setAgentPickerOpen(false);
      } catch (err) {
        setSubmitError({ message: err?.message || '拉起新会话失败，请重试', code: err?.code ?? null });
        setSubmitting(false);
        return;
      }
    } else if (!overrideAgentId && shouldPromptAgentPickOnSubmit({ targetAgent: effectiveTarget, agents, launchState })) {
      pendingSubmitRef.current = resolvedText;
      setHasPendingSubmit(true);
      setAgentPickerView(resolveInitialPickerView({
        agents,
        launchAvailable: Boolean(launchState?.available),
        pendingLaunchConfig,
        hasBots: onlineBotCount > 0,
      }));
      setAgentPickerOpen(true);
      return;
    }
    setSubmitting(true);
    setSubmitError(null);
    let capturedError = null;
    try {
      const anchor = { kind: COMPANION_ANCHOR_KINDS.EMPTY_SCENE, sceneId: sceneId ?? ':overview' };
      const result = await onSubmitPrompt({
        text: resolvedText,
        targetAgentId: overrideAgentId ?? effectiveTarget?.agentId ?? null,
        anchor,
        onError: err => { capturedError = err; },
      });
      const outcome = resolveSubmitOutcome(result, capturedError);
      if (outcome.ok) {
        lastFailedSubmitRef.current = null;
        setSubmitError(null);
        setText('');
        setSubmittedPrompt(true);
        onNotify?.('已发送给 AI，正在生成需求看板…');
      } else {
        lastFailedSubmitRef.current = { value: resolvedText, options };
        setSubmittedPrompt(false);
        setSubmitError({ message: outcome.message, code: outcome.code });
      }
    } catch (err) {
      lastFailedSubmitRef.current = { value: resolvedText, options };
      setSubmittedPrompt(false);
      setSubmitError({ message: err?.message || '发送失败，请稍后重试', code: err?.code ?? null });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="req-board-empty" data-testid="req-board-empty">
      <div className="req-board-empty-head">
        <h3 className="req-board-empty-title">
          {isPublicReview ? '暂未发布需求看板' : '暂无需求看板'}
        </h3>
      </div>

      {!isPublicReview && canCollaborateAgent && (
        <>
          <div className="req-board-empty-composer" data-testid="req-board-empty-composer">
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
              onAgentPickerViewChange={handleAgentPickerViewChange}
              onAgentPickerOpenChange={handleAgentPickerOpenChange}
              onSelectionChange={handleLaunchSelectionChange}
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
          {submittedPrompt && !submitError && (
            <span className="req-board-meta" data-testid="req-empty-submitted-hint">
              已发送，等待 AI 生成回写…
            </span>
          )}
          <div className="req-board-empty-chips">
            <Button
              size="sm"
              variant="secondary"
              isDisabled={submitting}
              data-testid="req-empty-chip-overview"
              label="从项目需求文档生成需求概览"
              onClick={() => void handleSubmit(REQUIREMENT_BOARD_PROMPTS.generateOverview)}
            />
            <Button
              size="sm"
              variant="secondary"
              isDisabled={submitting}
              data-testid="req-empty-chip-metrics"
              label="拉取迭代基线与数据对比"
              onClick={() => void handleSubmit(REQUIREMENT_BOARD_PROMPTS.fetchMetrics)}
            />
          </div>
        </>
      )}

      {!isPublicReview && typeof onManualCreate === 'function' && (
        <Button
          size="sm"
          variant="ghost"
          data-testid="req-empty-manual-create"
          label="手动新建概览"
          onClick={onManualCreate}
        />
      )}
    </div>
  );
}
