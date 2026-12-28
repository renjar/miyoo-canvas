import React, { useMemo, useRef } from 'react';
import { DOCS_BROWSER_PANE_KIND } from '../docs-browser/docs-browser-model.mjs';
import { registerDocsBrowserExtension, resolveAddablePaneItems } from '../docs-browser/register-docs-browser';
import { createLeftTopSlotRegistry } from '../workspace/workspace-registry.mjs';
import { createBuiltinRightPaneRegistry } from '../workspace/workspace-shell';
import { resolveSceneEntryById } from '../workspace/scene-navigation-model.mjs';
import {
  REQUIREMENT_BOARD_MENU_ITEM,
  RequirementBoardPaneContainer,
  createRequirementBoardPaneDefinition,
  createRequirementBoardSlotEntry,
} from './register-requirement-board';
import { REQUIREMENT_BOARD_PANE_KIND, safeReferenceUrl } from './requirement-board-model.mjs';
import { useRequirementBoard } from './use-requirement-board';

/**
 * 封装需求看板与工作台布局壳（右栏面板注册表、LeftTopSlot、+ 新建恢复入口、定位画板、资料外链与 Agent 发送）的薄连接层。
 */
export function useRequirementBoardWorkspace({
  rightPanes,
  leftTopSlots,
  newMenu,
  capabilities,
  isPublicReview,
  data,
  storage,
  eventKey,
  showTransientStatus,
  renameRightTabRef,
  projectTitle,
}) {
  const reqBoard = useRequirementBoard({
    projectSlug: data.scope,
    storage,
    eventKey,
    isPublicReview,
  });
  const ctxRef = useRef({});
  const paneStateRef = useRef({});
  paneStateRef.current = {
    board: reqBoard.board,
    metrics: reqBoard.metrics,
    loading: reqBoard.loading,
    saving: reqBoard.saving,
    error: reqBoard.error,
    saveBoard: reqBoard.saveBoard,
    projectTitle,
    isPublicReview,
    canCollaborateAgent: capabilities.canCollaborateAgent,
    canUseDocsBrowser: capabilities.canUseDocsBrowser,
    storage,
    showTransientStatus,
  };

  const rightPaneRegistry = useMemo(() => {
    const registry = createBuiltinRightPaneRegistry(rightPanes);
    registerDocsBrowserExtension({
      rightPanes: registry,
      enabled: capabilities.canUseDocsBrowser,
      projectSlug: data.scope,
      storage,
      onRenameTab: (id, nextTitle) => renameRightTabRef.current?.(id, nextTitle),
      onNotify: showTransientStatus,
    });
    registry.register(createRequirementBoardPaneDefinition({
      renderPane: () => {
        const s = paneStateRef.current;
        const c = ctxRef.current;
        return (
          <RequirementBoardPaneContainer
            board={s.board}
            metrics={s.metrics}
            loading={s.loading}
            saving={s.saving}
            error={s.error}
            projectTitle={s.projectTitle}
            isPublicReview={s.isPublicReview}
            canCollaborateAgent={s.canCollaborateAgent}
            canUseDocsBrowser={s.canUseDocsBrowser}
            agents={c.agents ?? []}
            targetAgent={c.targetAgent ?? null}
            launchState={c.launchState ?? null}
            sceneId={c.current?.id ?? null}
            sceneTitle={c.current?.title ?? ''}
            storage={s.storage}
            voice={c.voice ?? null}
            promptVoiceResult={c.promptVoiceResult ?? null}
            selectedBot={c.selectedBot}
            onSelectBot={c.onSelectBot}
            onSelectSession={c.onSelectSession}
            onConfirmLaunch={c.onConfirmLaunch}
            onSubmitPrompt={c.onSubmitPrompt}
            onSaveBoard={s.saveBoard}
            onLocateBoard={c.onLocateBoard}
            onOpenReference={c.onOpenReference}
            onNotify={s.showTransientStatus}
          />
        );
      },
    }));
    return registry;
  }, [rightPanes, capabilities.canUseDocsBrowser, data.scope, storage, showTransientStatus, renameRightTabRef]);

  const bindContext = nextCtx => {
    const { layout, model, entries, current, chooseScene, locateBoard } = nextCtx;
    ctxRef.current = {
      ...nextCtx,
      onLocateBoard: (sceneId, boardId) => {
        if (layout?.rightPane?.fullscreen) layout.toggleRightFullscreen();
        const inferredSceneId = sceneId || (boardId ? model?.groupOf?.(boardId) : null);
        if (inferredSceneId && inferredSceneId !== current?.id) {
          const entry = resolveSceneEntryById(inferredSceneId, entries ?? []);
          if (entry) chooseScene?.(entry);
        }
        if (boardId) locateBoard?.(boardId);
      },
      onOpenReference: (rawUrl, refTitle) => {
        const safeUrl = safeReferenceUrl(rawUrl);
        if (!safeUrl) {
          showTransientStatus?.('仅支持打开 http/https 链接');
          return;
        }
        if (capabilities.canUseDocsBrowser) {
          layout?.openTab?.(DOCS_BROWSER_PANE_KIND, { initialUrl: safeUrl, title: refTitle || undefined });
          return;
        }
        if (typeof window !== 'undefined') {
          window.open(safeUrl, '_blank', 'noopener,noreferrer');
        }
      },
    };
  };

  const resolveLeftTopSlots = activeTabKind => {
    const registry = createLeftTopSlotRegistry(leftTopSlots?.entries?.() ?? []);
    const entry = createRequirementBoardSlotEntry({
      isPublicReview,
      hidden: reqBoard.hidden,
      hasContent: reqBoard.hasContent,
      active: activeTabKind === REQUIREMENT_BOARD_PANE_KIND,
      onOpen: () => ctxRef.current.layout?.openTab?.(REQUIREMENT_BOARD_PANE_KIND),
      onHide: () => {
        reqBoard.setHidden(true);
        ctxRef.current.layout?.closeTabsByKind?.(REQUIREMENT_BOARD_PANE_KIND);
      },
    });
    if (entry && !registry.entries().some(item => item.id === entry.id)) {
      registry.register(entry);
    }
    return registry;
  };

  const addablePaneItems = useMemo(() => {
    const base = resolveAddablePaneItems({ newMenu, rightPaneRegistry, canUseDocsBrowser: capabilities.canUseDocsBrowser });
    if (!isPublicReview && reqBoard.hidden && !base.some(item => item.id === REQUIREMENT_BOARD_PANE_KIND)) {
      return [
        {
          ...REQUIREMENT_BOARD_MENU_ITEM,
          onSelect: () => {
            reqBoard.setHidden(false);
            ctxRef.current.layout?.openTab?.(REQUIREMENT_BOARD_PANE_KIND);
          },
        },
        ...base,
      ];
    }
    return base;
  }, [newMenu, rightPaneRegistry, capabilities.canUseDocsBrowser, isPublicReview, reqBoard.hidden, reqBoard.setHidden]);

  return { reqBoard, rightPaneRegistry, bindContext, resolveLeftTopSlots, addablePaneItems };
}
