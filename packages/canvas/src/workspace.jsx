import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { BRIDGE_COMMANDS } from '@miyoo/schema/bridge-messages';
import { createRoot } from 'react-dom/client';
import { Center, LayoutPanel, MiYooProvider, SizeProvider, Text, canvasTheme } from './ui/controls';
import { Canvas } from './canvas/canvas';
import { useBoardBridges } from './board/board-bridge';
import { BACK_BOUNDARY_NOTICE } from './board/back-boundary.mjs';
import { useBoardMoves, useCanvasData } from './canvas/canvas-data';
import { useCanvasHistory } from './history/use-canvas-history';
import { createBoardMoveCommand } from './history/canvas-commands.mjs';
import { pruneDeliveredSheetCommands } from './history/comment-commands.mjs';
import { mergeConnectedAndPresence } from './agents/agent-target.mjs';
import { deriveWorkspaceAgentActivity } from './agents/agent-activity-selector.mjs';
import { EmptyCanvasChatLanding, shouldShowEmptyCanvasChat } from './agents/empty-canvas-chat';
import { EmptySceneAgentBanner } from './agents/empty-scene-agent-banner';
import { useAgentSessionActions } from './agents/agent-session-manager';
import { useAgentLaunch } from './agents/use-agent-launch';
import { useCompanionWorkspace } from './agents/use-companion-workspace';
import { useCanvasReview } from './review/canvas-review';
import { useVoiceComment } from './review/use-voice-comment';
import { VoiceRecordingBeacon } from './ui/voice-pill';
import { usePropertyHistory } from './board/board-properties';
import { selectSingleBoard } from './canvas/board-selection.mjs';
import { ShortcutGuide, useReviewShortcuts } from './review/review-tools';
import { consumeConnectProxyResume } from './board/direct-board-connect.mjs';
import { useFloatingPanel } from './workspace/floating-panel';
import { WorkspaceInspector } from './workspace/workspace-inspector';
import { Scenes } from './workspace/scene-nav';
import { WorkspaceShell } from './workspace/workspace-shell';
import { useRequirementBoardWorkspace } from './requirement-board/use-requirement-board-workspace';
import { useWorkspaceLayout } from './workspace/use-workspace-layout';
import { GlobalSettingsMenu } from './workspace/global-settings-menu';
import { themeStore } from './workspace/theme.mjs';
import { installInputModalityListeners, preferencesStore } from './workspace/preferences.mjs';
import { workspaceLeftTopSlots, workspaceNewMenu, workspaceRightPanes, workspaceSlots } from './workspace/workspace-slots';
import { isEmbeddedHostBrowser } from './workspace/host-browser.mjs';
import { overviewId } from './workspace/scene-model.mjs';
import { requestJsonResponse } from './lib/request-json.mjs';
import { hasChangeSheetDeliveryFallback, selectChangeSheetBacklogItems, shouldShowChangeSheetEntry } from './inspector/change-sheet-visibility.mjs';
import { ChangeSheetToolbarButton } from './inspector/unified-change-sheet';
import { useChangeSheet } from './inspector/use-change-sheet';
import { useStyleDrafts } from './inspector/style-drafts';
import { PanelClose, StateView, ToolButton } from './ui';
import { ErrorBoundary } from './ui/error-boundary';
import { MOTION_PRESETS, MotionPanel } from './ui/motion';
import { projectSlugFromLocation } from './canvas/project-path.mjs';
import { ProjectListPage } from './workspace/project-list';
import { resolveRestoreSceneTarget, resolveSceneEntryById } from './workspace/scene-navigation-model.mjs';
import { EmptyScenesGuide } from './workspace/empty-scenes-guide';
import { WorkspaceChangeSheetContent, createWorkspaceNoteHandlers, locateWorkspaceChangeItem } from './workspace/workspace-change-sheet';
import { applySceneRestoreTransition, useSceneActions, useSceneNavigation } from './workspace/use-scene-navigation';
import { useSelectionMode } from './workspace/use-selection-mode';
import { usePanelToggles } from './workspace/use-panel-toggles';
import { useBoardRefresh } from './workspace/use-board-refresh';
import { useServiceLogin } from './workspace/use-service-login';
import { ServiceLoginOverlay } from './workspace/service-login-modal';
import { useAgentSelection } from './workspace/use-agent-selection';
import { createCapabilityGate } from './workspace/capabilities.mjs';
import { PublicAuthGate, PublicReviewerEntryDialog, shouldShowReviewerEntry } from './workspace/public-review-gates';
import { confirmReviewerEntry, hasConfirmedReviewerEntry } from './review/review-author.mjs';
import { useExpandBoard } from './flow/use-expand-board';
import './tokens.css';
import './workspace.css';
import './ui/shell.css';

function storage() {
  try { return window.localStorage; } catch { return undefined; }
}

function sessionStorageSafe() {
  try { return window.sessionStorage; } catch { return undefined; }
}

function Workspace({
  data,
  patchDocument,
  refreshData,
  fileError,
  connected,
  changesEventKey = 0,
  requirementBoardEventKey = 0,
  agents = [],
  connectedAgents = [],
  previews = [],
  oversizedServices = [],
  slots = workspaceSlots,
  leftTopSlots = workspaceLeftTopSlots,
  rightPanes = workspaceRightPanes,
  newMenu = workspaceNewMenu,
}) {
  const capabilities = useMemo(() => createCapabilityGate(data.runtime), [data.runtime]);
  const isPublicReview = capabilities.serverMode === 'public-review';
  const [reviewerEntryOpen, setReviewerEntryOpen] = useState(() => shouldShowReviewerEntry({
    serverMode: capabilities.serverMode,
    canWriteAnnotation: capabilities.canWriteAnnotation,
    confirmed: hasConfirmedReviewerEntry(storage(), data.scope),
  }));
  const title = data.view.title ?? 'MiYoo 画布';
  const [connectResume] = useState(() => consumeConnectProxyResume(sessionStorageSafe(), data.scope));
  const [browserStatus, setBrowserStatus] = useState('');
  const statusTimerRef = useRef(null);
  useEffect(() => () => clearTimeout(statusTimerRef.current), []);
  const clearBrowserStatus = useCallback(() => {
    clearTimeout(statusTimerRef.current);
    setBrowserStatus('');
  }, []);
  const showTransientStatus = useCallback((message, durationMs = 3000) => {
    clearTimeout(statusTimerRef.current);
    const normalized = (durationMs === 0 && typeof message === 'string' && message)
      ? { text: message, kind: 'error', onClose: clearBrowserStatus }
      : message;
    setBrowserStatus(normalized);
    if (normalized && durationMs > 0) {
      statusTimerRef.current = setTimeout(() => {
        setBrowserStatus(prev => (prev === normalized ? '' : prev));
      }, durationMs);
    }
  }, [clearBrowserStatus]);

  const renameRightTabRef = useRef(null);
  const reqBoardWs = useRequirementBoardWorkspace({
    rightPanes, leftTopSlots, newMenu, capabilities, isPublicReview, data, storage: storage(),
    eventKey: requirementBoardEventKey, showTransientStatus, renameRightTabRef, projectTitle: title,
  });
  const { rightPaneRegistry, addablePaneItems } = reqBoardWs;
  const canvasActive = true;
  const bridges = useBoardBridges({ isPublicReview });
  // 首层页面请求返回但无可退历史：原地不动，仅用状态栏轻提示。
  useEffect(() => bridges.onBackBoundary(() => showTransientStatus(BACK_BOUNDARY_NOTICE)), [bridges, showTransientStatus]);
  const activateCanvasRef = useRef(null);
  const onActivateCanvas = useCallback(() => { activateCanvasRef.current?.(); }, []);
  const sceneNav = useSceneNavigation({ data, storage: storage(), connectResume, onActivateCanvas });
  const {
    model,
    entries,
    cameraSession,
    resumeBoardId,
    resumeEdit,
    current,
    scene,
    cameraOrigin,
    cameraControlRef,
    firstBoard,
    chooseScene,
    locateBoard,
    bindNavigationActions,
  } = sceneNav;

  const selectionMode = useSelectionMode({
    data,
    model,
    scene,
    firstBoard,
    resumeBoardId,
    resumeEdit,
    bridges,
    cameraSession,
    refreshData,
    sessionStorage: sessionStorageSafe(),
    canvasActive,
    showTransientStatus,
    capabilities,
  });
  const {
    setSelectedIds,
    selectedList,
    selectedBoardIds,
    selectedSection,
    selected,
    board,
    sectionItem,
    floatingTarget,
    mode,
    boardFocus,
    setBoardFocus,
    selectBoard,
    clearMultiSelection,
    changeMode,
    handlePickElement,
    handleSelectBoard,
    handleUnbridgedEditAttempt,
    handleRestoreProperty,
    handleDeleteSelectedBoards,
    directPromptToast,
    bindSelectionActions,
  } = selectionMode;

  const panelToggles = usePanelToggles({
    storage: storage(),
    resumeEdit,
    hasInitialBoard: Boolean(selected),
    bridges,
    canvasActive,
  });
  const {
    overlays,
    navigation,
    setNavigation,
    setTemporaryScenes,
    helpOpen,
    setHelpOpen,
    openHelp,
    floatingHidden,
    setFloatingHidden,
    titleFocusRequest,
    inspectorPinned,
    inspectorOpen,
    setInspectorOpen,
    showingBoard,
    setShowingBoard,
    inspectorRef,
    inspectorMotion,
    drawerLayout,
    toggleInspectorPin,
    toggleScenePanel,
    togglePanels,
    toggleOverlays,
    closeInspector,
    inspectBoard,
    escapeInspector,
    restoreCanvas,
    bindPanelActions,
  } = panelToggles;

  const layout = useWorkspaceLayout({ storage: storage(), rightPaneRegistry, drawerLayout, scope: data.scope });
  renameRightTabRef.current = layout.renameTab;
  activateCanvasRef.current = () => {
    if (layout.rightPane.fullscreen) layout.toggleRightFullscreen();
  };

  const mergedAgents = useMemo(() => mergeConnectedAndPresence(connectedAgents, agents), [connectedAgents, agents]);
  const changeSheet = useChangeSheet({
    projectIdHint: data.scope, changesEventKey, annotationsEtag: data.etags?.annotations,
    canvasEtag: data.etags?.canvas, connected, patchDocument, agents: mergedAgents,
    enabled: capabilities.canManageChanges,
  });
  const workspaceActivity = useMemo(() => deriveWorkspaceAgentActivity({ canCollaborateAgent: capabilities.canCollaborateAgent, presenceAgents: agents, connectedAgents, changeItems: changeSheet.state.items, changeBatches: changeSheet.state.batches, model }), [capabilities.canCollaborateAgent, agents, connectedAgents, changeSheet.state.items, changeSheet.state.batches, model]);
  const changeItemsByAnnotationId = useMemo(() => {
    const map = new Map();
    for (const item of changeSheet.state.items) {
      if (item.kind === 'comment' && item.annotationId) {
        map.set(item.annotationId, item);
      }
    }
    return map;
  }, [changeSheet.state.items]);
  const reviewBridgeRef = useRef({});
  const companionVoiceRef = useRef(null);
  const voice = useVoiceComment({
    serverMode: capabilities.serverMode, voiceSummarizeEnabled: Boolean(data?.runtime?.voiceSummarizeEnabled), voiceSummarizeProtocol: data?.runtime?.voiceSummarizeProtocol ?? null, voiceSttSource: data?.runtime?.voiceSttSource ?? 'none', browserStt: data?.runtime?.browserStt ?? null, currentSceneTabId: current.id, mode, showTransientStatus,
    onCommitVoice: payload => (payload?.snapshot?.targetKind === 'prompt' ? companionVoiceRef.current?.(payload) : reviewBridgeRef.current.commitVoice?.(payload)),
    onFallbackToText: snap => reviewBridgeRef.current.fallbackVoiceToText?.(snap),
    onJumpToVoice: snap => { if (snap?.sceneTabId && snap.sceneTabId !== current.id) { const entry = resolveSceneEntryById(snap.sceneTabId, entries); if (entry) chooseScene(entry); } const note = snap?.targetKind === 'reply' && snap.replyNoteId ? reviewBridgeRef.current.stored?.find(item => item.id === snap.replyNoteId) : null; if (note) void reviewBridgeRef.current.open?.(note, false, locateBoard, true); else if (snap?.anchor?.scene) locateBoard(snap.anchor.scene); },
  });

  const canvasHistory = useCanvasHistory({
    getLatestSnapshot: () => patchDocument.getLatestSnapshot?.() ?? { data, etags: data.etags ?? {} },
    canEditCanvas: capabilities.canEditCanvas,
    canWriteAnnotation: capabilities.canWriteAnnotation,
    isPublicReview,
    onAfterRestore: command => {
      const targetScene = resolveRestoreSceneTarget({ command, currentId: current.id, entries, sceneBoards: scene?.boards ?? [], model });
      if (targetScene) chooseScene(targetScene);
    },
  });
  useEffect(() => {
    pruneDeliveredSheetCommands(canvasHistory.engine, changeSheet.state.items, changeItemsByAnnotationId);
  }, [changeSheet.state.items, changeItemsByAnnotationId, canvasHistory.engine]);

  const review = useCanvasReview({
    data, patchDocument, storage: storage(), selectBoard, boards: model.boards, bridges, mode, selected,
    changeItemsByAnnotationId, capabilities, voice, currentSceneTabId: current.id, historyEngine: canvasHistory.engine,
    onDirectDispatchComment: capabilities.canCollaborateAgent ? handleDirectDispatchComment : undefined,
    onRecallItem: capabilities.canManageChanges ? (id => changeSheet.recallItems([id])) : undefined,
    onDismissActive: () => {
      if (changeSheet.state.selectedItemId) { ++locating.current; changeSheet.selectItem(null); }
    },
  });
  reviewBridgeRef.current = review;
  const handleRestoreWithScene = useCallback((ids, entry, redo) => {
    handleRestoreProperty(ids, entry, redo);
    applySceneRestoreTransition(entry, redo, { currentId: current.id, entries, chooseScene });
  }, [handleRestoreProperty, chooseScene, current.id, entries]);
  const history = usePropertyHistory(data, patchDocument, {
    onRestore: handleRestoreWithScene,
    historyEngine: canvasHistory.engine,
    sceneScopeId: current.id,
  });
  const boardMoves = useBoardMoves(data, model, patchDocument, {
    historyEngine: canvasHistory.engine,
    sceneScopeId: current.id,
    createMoveCommand: ({ entry, sceneScopeId }) => createBoardMoveCommand({
      entry,
      sceneScopeId,
      patchDocument,
      getModel: () => model,
    }),
  });

  const styles = useStyleDrafts({
    bridges,
    board,
    locateBoard,
    mode,
    active: canvasActive,
    onPick: handlePickElement,
    onSyncDraftChange: changeSheet.syncStyleChange,
    onSyncNoteChange: changeSheet.syncStyleNote,
    onSyncClearDrafts: changeSheet.clearPendingStyleDrafts,
    sheetItems: changeSheet.state.items,
    sheetLoaded: changeSheet.loaded,
    boards: model.boards,
    historyEngine: canvasHistory.engine,
    sceneScopeId: current.id,
  });
  const hasInspector = capabilities.canEditCanvas
    ? (mode === 'edit'
      ? (Boolean(styles.element) || (showingBoard && (Boolean(board) || Boolean(sectionItem))))
      : (mode === 'preview' && (Boolean(board) || Boolean(sectionItem) || selectedBoardIds.length >= 2)))
    : (capabilities.canManageScenarios && mode === 'preview' && Boolean(board) && Boolean(selected));
  const inspectorVisible = hasInspector && inspectorOpen && (mode !== 'preview' || showingBoard) && (mode !== 'edit' || Boolean(styles.element) || showingBoard);
  const floating = !inspectorPinned && !drawerLayout && (mode === 'edit' || showingBoard || !inspectorOpen);
  useFloatingPanel(inspectorRef, floating && inspectorVisible && canvasActive, floatingTarget,
    mode === 'edit' ? styles.anchorRect : null, inspectorMotion, setFloatingHidden, changeSheet.open, floating);

  useEffect(() => {
    if (drawerLayout) return;
    if (inspectorPinned && inspectorVisible) {
      layout.openTab('inspector', { title: '属性' });
    } else {
      layout.closeTabsByKind('inspector');
    }
  }, [drawerLayout, inspectorPinned, inspectorVisible, layout.openTab, layout.closeTabsByKind]);

  const syncedChangesOpenRef = useRef(false);
  useEffect(() => {
    if (drawerLayout) return;
    if (!syncedChangesOpenRef.current) {
      syncedChangesOpenRef.current = true;
      if (capabilities.canManageChanges && layout.rightPane.tabs.some(t => t.kind === 'changes')) {
        if (!changeSheet.open) changeSheet.setOpen(true);
        return;
      }
    }
    if (capabilities.canManageChanges && changeSheet.open) layout.openTab('changes', { title: '变更清单' });
    else layout.closeTabsByKind('changes');
  }, [drawerLayout, capabilities.canManageChanges, changeSheet.open, layout.openTab, layout.closeTabsByKind]);

  function clearSelectedChangeItem() {
    const selectedId = changeSheet.state.selectedItemId;
    if (!selectedId) return false;
    const selectedItem = changeSheet.state.items.find(entry => entry.id === selectedId) ?? null;
    ++locating.current;
    changeSheet.selectItem(null);
    review.leave();
    review.setRowHighlight(null);
    review.setPinHighlight(null);
    styles.dismissSelection();
    const clearSelectionCmd = BRIDGE_COMMANDS.CLEAR_SELECTION;
    if (selectedItem?.sceneId) {
      bridges.get(selectedItem.sceneId)?.request?.(clearSelectionCmd).catch(() => {});
    } else {
      for (const bridge of bridges.values()) {
        bridge?.request?.(clearSelectionCmd).catch(() => {});
      }
    }
    return true;
  }

  useReviewShortcuts({
    active: canvasActive, mode, changeMode, togglePanels, openHelp,
    canEditCanvas: capabilities.canEditCanvas,
    canWriteAnnotation: capabilities.canWriteAnnotation,
    canManageScenarios: capabilities.canManageScenarios,
    dismissInspector: escapeInspector,
    dismissExpanded: () => clearSelectedChangeItem() || voice.handleEscape() || styles.dismissSelection() || review.dismissExpanded() || companionRef.current?.dismissSceneEntry?.(),
    restore: restoreCanvas,
  });

  useEffect(() => {
    document.title = title;
  }, [title]);

  bindNavigationActions({
    closeNavigationDrawers: () => {
      setNavigation(false);
      setTemporaryScenes(false);
    },
    onLeaveReview: () => review.leave(),
    onSwitchSceneBoard: boardId => {
      setBoardFocus(null);
      setSelectedIds(selectSingleBoard(boardId));
    },
    onLocateBoard: (id, animate) => {
      setSelectedIds(selectSingleBoard(id));
      setBoardFocus({ id, animate });
    },
  });

  bindSelectionActions({
    helpOpen,
    drawerLayout,
    inspectorPinned,
    inspectorOpen,
    showingBoard,
    setInspectorOpen,
    setShowingBoard,
    review,
    styles,
    history,
  });

  bindPanelActions({
    mode,
    selected: selected ?? selectedSection,
    selectedListLength: selectedList.length,
    changeSheet,
    review,
    styles,
    history,
    boardMoves,
    canvasHistory,
    selectBoard,
    changeMode,
    clearSelectedChangeItem,
    clearMultiSelection,
    toggleCanvasFullscreen: layout.toggleCanvasFullscreen,
  });

  const locating = useRef(0);
  const handleLocateChangeItem = item => locateWorkspaceChangeItem(item, {
    locating, changeSheet, clearSelectedChangeItem, review, model, entries, current, chooseScene,
    setSelectedIds, mode, changeMode, drawerLayout, locateBoard, capabilities, companion, bridges, styles, cameraControlRef,
  });

  const { refreshingBoardIds, refreshingScene, refreshScene, refreshCurrentScene, handleRefreshCurrentPage, suppressedAnnotationBoardIds } = useBoardRefresh({ bridges, changeSheet, styles, board, scene, allBoards: model?.boards, agents });
  const serviceLogin = useServiceLogin({ scope: data.scope, runtimeServices: data.runtime?.services, allBoards: model?.boards, bridges, refreshScene, reviewerEntryOpen, onStatus: showTransientStatus });

  const { handleVerifyItem, handleVerifyNote, handleCompleteNote } = createWorkspaceNoteHandlers({
    review, changeSheet, changeItemsByAnnotationId, clearSelectedChangeItem,
  });

  const sessionActions = useAgentSessionActions({ onNotify: showTransientStatus });
  const agentLaunch = useAgentLaunch({ connected, enabled: capabilities.canCollaborateAgent, storage: storage(), onNotify: showTransientStatus });

  const {
    activeSelectedTargetAgentId, selectedBoardTargetAgentId, pendingTargetPick, setPendingTargetPick,
    hasWakeableAgent, targetResolution, commentTargetAgent, commentNeedsAgentPick, inspectorTargetAgent,
    changeSheetAgents, dispatchTargetItems, handleLaunchedSession, handleNotifyAgent, handleSelectTargetAgent,
  } = useAgentSelection({
    mergedAgents, changeSheet, review, styles, onActivateCanvas, model, entries,
    selected, board, currentGroupId: current.id, currentGroupTitle: current.title,
    canCreateSession: capabilities.canCollaborateAgent && agentLaunch.available,
    showTransientStatus, clearBrowserStatus,
  });

  const backlogItems = useMemo(() => selectChangeSheetBacklogItems(changeSheet.state), [changeSheet.state]);
  const hasChangeSheetError = hasChangeSheetDeliveryFallback(changeSheet.state);
  const showChangeSheetEntry = capabilities.canManageChanges
    && (!review.pending || hasChangeSheetError)
    && shouldShowChangeSheetEntry({
      state: changeSheet.state,
      backlogItems,
      reviewStored: review.stored,
    });
  const hasActiveDelivery = Boolean(
    changeSheet.state.delivery?.inFlight
    || changeSheet.state.items.some(item => item.unifiedState === 'queued' || item.unifiedState === 'processing'),
  );

  useEffect(() => {
    if (changeSheet.open && !showChangeSheetEntry && !pendingTargetPick) {
      changeSheet.setOpen(false);
    }
  }, [changeSheet.open, showChangeSheetEntry, pendingTargetPick, changeSheet.setOpen]);

  const directLaunchContext = useMemo(() => ({
    launchState: agentLaunch,
    currentGroupId: current.id,
    currentGroupTitle: current.title,
    storage: storage(),
  }), [agentLaunch, current.id, current.title]);

  async function handleDirectDispatchComment(annotationId, targetAgentId = null, options = null) {
    if (!capabilities.canCollaborateAgent || !annotationId) return { ok: false };
    if (options?.launchConfig && agentLaunch.launchSession) {
      const boardId = options.boardId ?? selected ?? null;
      const inferredGroupId = (boardId && model?.groupOf?.(boardId)) || current.id || null;
      const inferredGroupTitle = entries.find(entry => entry.id === inferredGroupId)?.title ?? current.title ?? null;
      const res = await agentLaunch.launchSession({
        ...options.launchConfig,
        groupId: inferredGroupId && !String(inferredGroupId).startsWith(':') ? inferredGroupId : null,
        groupTitle: inferredGroupTitle,
        boardId,
        itemIds: [`comment:${annotationId}`],
        dispatchChanges: true,
      });
      if (res?.ok) {
        handleLaunchedSession(res, boardId);
        if (review.active === annotationId) review.closeActive(); else review.leave();
        void changeSheet.refresh();
      } else if (res?.message) {
        showTransientStatus(res.message);
      }
      return res;
    }
    const ok = await dispatchTargetItems({
      itemIds: [`comment:${annotationId}`],
      boardId: options?.boardId ?? selected ?? null,
      refreshFirst: !targetAgentId,
      targetAgentId,
      createNewSession: Boolean(options?.createNewSession),
      onDispatched: () => { if (review.active === annotationId) review.closeActive(); else review.leave(); },
    });
    if (ok) { if (review.active === annotationId) review.closeActive(); else review.leave(); }
    return { ok };
  }

  const sceneActions = useSceneActions({
    data,
    model,
    history,
    current,
    entries: sceneNav.entries,
    chooseScene,
    selectedList,
    onClearSelection: () => handleSelectBoard(null, true),
  });
  const companionRef = useRef(null);
  const handleSwitchSceneNav = target => { chooseScene(target); if (target?.id && !String(target.id).startsWith(':')) companionRef.current?.activateSceneEntry?.(target.id); };
  const scenes = <Scenes scope={data.scope} current={current} onSwitch={handleSwitchSceneNav} onPrewarmScene={target => { if (target?.id && target.id !== current.id) void bridges?.prewarmBoardSnapshots?.(model.scene(target.id)?.boards?.map(b => b.id)); }} onRenameGroup={capabilities.canEditCanvas ? sceneActions.renameScene : undefined} onUpdateGroupIcon={capabilities.canEditCanvas ? sceneActions.updateSceneIcon : undefined} onDeleteGroup={capabilities.canEditCanvas ? sceneActions.deleteScene : undefined} onReorderGroups={capabilities.canEditCanvas ? sceneActions.reorderScenes : undefined} onRenameCategory={capabilities.canEditCanvas ? sceneActions.renameCategory : undefined} onDeleteCategory={capabilities.canEditCanvas ? sceneActions.deleteCategory : undefined} onMoveSceneToCategory={capabilities.canEditCanvas ? sceneActions.moveSceneToCategory : undefined} groups={model.navigation} editingId={sceneActions.editingSceneId} onEditingIdChange={sceneActions.setEditingSceneId} sceneActivityById={workspaceActivity.sceneActivityById} categoryActivityById={workspaceActivity.categoryActivityById} settledSceneIds={workspaceActivity.settledSceneIds} canCollaborateAgent={capabilities.canCollaborateAgent} />;
  const inspectorClose = <ToolButton size={16} label="关闭检查器" icon="X" className="workspace-inspector-close" onClick={closeInspector} />;
  const inspectorActions = <>
    {(mode === 'edit' || showingBoard) && <ToolButton size={16} label={inspectorPinned ? '改为跟随画板' : '固定到右侧'} icon={inspectorPinned ? 'PinOff' : 'Pin'} morph="pin"
      selected={inspectorPinned} onClick={toggleInspectorPin} />}
    {inspectorClose}
  </>;
  const statusToast = browserStatus || directPromptToast;

  const expandBoard = useExpandBoard({ data, model, scene, styles, history, patchDocument, locateBoard, changeMode, showTransientStatus });
  const companionSuppressedBoardIds = useMemo(() => new Set([...refreshingBoardIds, ...workspaceActivity.activeGlowBoardIds]), [refreshingBoardIds, workspaceActivity.activeGlowBoardIds]);
  const showEmptyCanvasChat = shouldShowEmptyCanvasChat({
    entries,
    scene,
    canCollaborateAgent: capabilities.canCollaborateAgent,
    isPublicReview,
  });
  const companion = useCompanionWorkspace({
    canvasActive, overlays, connected, canCollaborateAgent: capabilities.canCollaborateAgent, isPublicReview, mode,
    current, scene, model, bridges, styles, review, changeSheet, mergedAgents,
    activeAgents: workspaceActivity.effectiveAgents, suppressedBoardIds: companionSuppressedBoardIds,
    targetAgent: inspectorTargetAgent ?? commentTargetAgent,
    agentLaunch, storage: storage(), voice, selectedBoardIds, selectedSection,
    editingSceneId: sceneActions.editingSceneId, isSceneWorking: Boolean(workspaceActivity.sceneActivityById[current.id]?.active),
    suppressEmptySceneEntry: showEmptyCanvasChat,
    settledSceneIds: workspaceActivity.settledSceneIds, expandBoard,
    dispatchTargetItems, handleSelectTargetAgent, handleLaunchedSession, handleVerifyItem, locateBoard, cameraControlRef, showTransientStatus,
  });
  companionRef.current = companion;
  companionVoiceRef.current = companion.handlePromptVoiceResult;

  const showOpenExternal = isEmbeddedHostBrowser();
  const handleOpenExternal = useCallback(async () => {
    setBrowserStatus('');
    try {
      const { ok, payload: result } = await requestJsonResponse('/api/open-external', {
        method: 'POST',
        body: { scene: current.id === overviewId ? '.' : current.id ?? '' },
      });
      if (!ok) showTransientStatus(result.message || '无法打开系统浏览器');
    } catch {
      showTransientStatus('无法连接画布服务以打开系统浏览器');
    }
  }, [current.id, showTransientStatus]);

  reqBoardWs.bindContext({
    layout, model, entries, current, chooseScene, locateBoard, agents: mergedAgents,
    targetAgent: companion.selectedBot ?? companion.sceneBoundAgent ?? inspectorTargetAgent ?? commentTargetAgent,
    selectedBot: companion.selectedBot, launchState: agentLaunch,
    voice, promptVoiceResult: companion.promptVoiceResult,
    onSelectBot: companion.handleSelectBot,
    onSelectSession: agent => companion.handleSelectSession(agent, null), onSubmitPrompt: companion.handleSubmitPrompt,
    onConfirmLaunch: agentLaunch?.launchSession ? async cfg => { const res = await agentLaunch.launchSession({ ...cfg, boardId: null, groupId: current?.id && !String(current.id).startsWith(':') ? current.id : null, groupTitle: current?.title ?? null }); if (res?.ok) handleLaunchedSession?.(res, null); return res; } : null,
  });

  const handleCloseRightTab = useCallback(tabId => {
    const target = layout.rightPane.tabs.find(tab => tab.id === tabId);
    if (target?.kind === 'inspector') {
      closeInspector();
      return;
    }
    if (target?.kind === 'changes') {
      clearSelectedChangeItem();
      setPendingTargetPick(null);
      changeSheet.setOpen(false);
      return;
    }
    layout.closeTab(tabId);
  }, [layout, closeInspector, changeSheet]);

  const inspector = <WorkspaceInspector mode={mode} showingBoard={showingBoard} styles={styles} fileError={fileError} history={history} boardMoves={boardMoves} data={data} model={model} bridges={bridges} selected={selected} selectedBoardIds={selectedBoardIds} selectedSection={selectedSection} board={board} sectionItem={sectionItem} titleFocusRequest={titleFocusRequest} expandBoard={expandBoard} canEditCanvas={capabilities.canEditCanvas} canManageScenarios={capabilities.canManageScenarios} />;
  const emptyGuide = <EmptyScenesGuide canEditCanvas={capabilities.canEditCanvas} onCreateScene={sceneActions.createScene} />;
  const scenePanelContent = (
    <div className="workspace-scene-directory">{entries.length === 0 ? emptyGuide : scenes}</div>
  );

  const globalSettingsRef = useRef(null);
  const openVoiceSettings = useCallback(() => globalSettingsRef.current?.openCategory?.('ai-voice'), []);
  const globalSettingsLeftOffset = !drawerLayout && !layout.canvasFullscreen ? layout.leftEffectiveWidth : 0;
  const globalSettingsTrigger = (
    <div className="workspace-top-action-chip" data-testid="comment-author-chip">
      <GlobalSettingsMenu profile={review.authorProfile}
        onChangeName={review.changeAuthorName} onSelectPreset={review.selectAuthorPreset}
        onUploadFile={review.uploadAuthorAvatar} onResetAvatar={review.resetAuthorAvatar}
        capabilities={capabilities} serverMode={capabilities.serverMode}
        voiceSummarizeEnabled={Boolean(data?.runtime?.voiceSummarizeEnabled)}
        voiceSummarizeSource={data?.runtime?.voiceSummarizeSource ?? 'none'}
        voiceSttSource={data?.runtime?.voiceSttSource ?? 'none'}
        browserStt={data?.runtime?.browserStt ?? null} appVersion={data?.runtime?.version ?? ''}
        agentLaunch={agentLaunch} projectId={data.scope} storage={storage()}
        leftOffset={globalSettingsLeftOffset} controllerRef={globalSettingsRef} />
    </div>
  );

  const changeSheetProps = {
    styles, review, narrow: drawerLayout, changeSheet, projectName: title,
    selectedBoardTargetAgentId, targetResolution, changeSheetAgents, handleSelectTargetAgent,
    pendingTargetPick, setPendingTargetPick, agentLaunch, current, storage: storage(),
    handleLaunchedSession, selected, clearSelectedChangeItem, handleLocateChangeItem,
    handleNotifyAgent, handleRefreshCurrentPage, handleVerifyItem,
  };

  function renderRightTabContent(tab, { active }) {
    if (tab.kind === 'inspector') {
      return (
        <div className="workspace-right-inspector" role="complementary" aria-label="检查器">
          <PanelClose.Provider value={inspectorActions}>{inspector}</PanelClose.Provider>
        </div>
      );
    }
    if (tab.kind === 'changes') {
      return <WorkspaceChangeSheetContent {...changeSheetProps} embedded />;
    }
    const def = rightPaneRegistry.get(tab.kind);
    return def?.render ? def.render({ tab, active }) : null;
  }

  return (
    <WorkspaceShell
      title={title}
      projectIcon={data.projectIcon ?? null}
      layout={layout}
      drawerLayout={drawerLayout}
      isPublicReview={isPublicReview}
      navigation={navigation}
      setNavigation={setNavigation}
      toggleScenePanel={toggleScenePanel}
      onCreateScene={capabilities.canEditCanvas ? sceneActions.createScene : null}
      onCreateCategory={capabilities.canEditCanvas ? sceneActions.createCategory : null}
      addablePaneItems={addablePaneItems}
      leftTopSlots={reqBoardWs.resolveLeftTopSlots(layout.activeRightTab?.kind)}
      serviceLoginAction={serviceLogin.headerAction}
      globalSettingsTrigger={globalSettingsTrigger}
      activeSceneTitle={current.title}
      scenePanelContent={scenePanelContent}
      scenesEmpty={entries.length === 0}
      rightPaneRegistry={rightPaneRegistry}
      onCloseRightTab={handleCloseRightTab}
      renderRightTabContent={renderRightTabContent}
      hasInspector={hasInspector}
      inspectorOpen={inspectorOpen}
      setInspectorOpen={setInspectorOpen}
      inspectorClose={inspectorClose}
      inspector={inspector}
      companionOverlay={companion.overlay}
      connected={connected}
      hasAgents={mergedAgents.length > 0}
      agents={workspaceActivity.effectiveAgents}
      slots={slots}
      statusToast={statusToast}
      projectId={data.scope}
      onOpenVoiceSettings={openVoiceSettings}
      canManageChanges={capabilities.canManageChanges}
      changeSheetOpen={changeSheet.open}
      changeSheetProps={changeSheetProps}
      overlaysFooter={<>
        <ShortcutGuide open={helpOpen} setOpen={setHelpOpen} capabilities={capabilities} />
        <ServiceLoginOverlay login={serviceLogin} />
        {reviewerEntryOpen && <PublicReviewerEntryDialog isOpen profile={review.authorProfile} defaultName={review.defaultAuthorName}
          onChangeName={review.changeAuthorName} onSelectPreset={review.selectAuthorPreset}
          onUploadFile={review.uploadAuthorAvatar} onResetAvatar={review.resetAuthorAvatar}
          onEnter={() => { review.confirmAuthorProfile?.(); confirmReviewerEntry(storage(), data.scope); setReviewerEntryOpen(false); }} />}
      </>}
    >
      {voice.shouldShowBeacon(review.active) && <VoiceRecordingBeacon elapsedMs={voice.state.elapsedMs} onJumpBack={voice.jumpBack} />}
      {capabilities.canCollaborateAgent && <EmptySceneAgentBanner scene={scene} agents={workspaceActivity.emptySceneAgentsById[current.id]} canCollaborateAgent={capabilities.canCollaborateAgent} />}
      <EmptyCanvasChatLanding
        visible={showEmptyCanvasChat && canvasActive}
        sceneId={current.id}
        sceneTitle={current.title}
        canCollaborateAgent={capabilities.canCollaborateAgent}
        isPublicReview={isPublicReview}
        agents={mergedAgents}
        targetAgent={companion.selectedBot ?? companion.sceneBoundAgent ?? inspectorTargetAgent ?? commentTargetAgent}
        selectedBot={companion.selectedBot}
        launchState={agentLaunch}
        storage={storage()}
        voice={voice}
        promptVoiceResult={companion.promptVoiceResult}
        onSelectBot={companion.handleSelectBot}
        onSelectSession={agent => companion.handleSelectSession(agent, null)}
        onConfirmLaunch={agentLaunch?.launchSession ? async cfg => {
          const res = await agentLaunch.launchSession({ ...cfg, boardId: null, groupId: current?.id && !String(current.id).startsWith(':') ? current.id : null, groupTitle: current?.title ?? null });
          if (res?.ok) handleLaunchedSession?.(res, null);
          return res;
        } : null}
        onSubmitPrompt={companion.handleSubmitPrompt}
      />
      <Canvas data={data} model={model} onChooseScene={chooseScene} scene={scene} agents={agents} connectedAgents={connectedAgents} derivedAgents={workspaceActivity.effectiveAgents} activeGlowBoardIds={workspaceActivity.activeGlowBoardIds}
        changeItems={changeSheet.state.items} changeBatches={workspaceActivity.effectiveChangeBatches} selected={selectedList}
        inspectedBoardId={inspectorOpen && showingBoard ? (selectedList.length >= 2 ? selectedList : (selected ?? selectedSection)) : null}
        onSelect={(next, user, opts) => { if (!next && user !== false) companionRef.current?.dismissSceneEntry?.(); handleSelectBoard(next, user, opts); }}
        onUnbridgedEditAttempt={handleUnbridgedEditAttempt}
        onDeleteSelected={handleDeleteSelectedBoards}
        onInspectBoard={capabilities.canEditCanvas || capabilities.canManageScenarios ? inspectBoard : undefined} title={current.title}
        active={canvasActive} overlays={overlays} onToggleOverlays={toggleOverlays}
        isPublicReview={capabilities.serverMode === 'public-review'}
        suppressedBoardIds={suppressedAnnotationBoardIds}
        mode={mode} onMode={changeMode} review={review} bridges={bridges} runtime={data.runtime} previews={previews}
        inspecting={styles.inspecting} selectedNodeId={styles.selectedNodeId} onPickSurfaceNode={styles.selectSurfaceNode} boardFocus={boardFocus}
        mobile={drawerLayout}
        cameraControlRef={cameraControlRef}
        worldPinLayer={companion.worldPinLayer} parkedDraftHandlers={companion.parkedDraftHandlers}
        changeItemsByAnnotationId={changeItemsByAnnotationId}
        hasWakeableAgent={capabilities.canCollaborateAgent && hasWakeableAgent} canCreateSession={capabilities.canCollaborateAgent && agentLaunch.available}
        directTargetAgent={capabilities.canCollaborateAgent ? commentTargetAgent : null} directNeedsAgentPick={capabilities.canCollaborateAgent && commentNeedsAgentPick} directLaunchContext={capabilities.canCollaborateAgent ? directLaunchContext : null} directAgents={capabilities.canCollaborateAgent ? mergedAgents : []} onSelectDirectTargetAgent={capabilities.canCollaborateAgent ? handleSelectTargetAgent : null}
        onMarkVerified={capabilities.canManageAnnotation ? handleVerifyNote : undefined} onCompleteComment={capabilities.canManageAnnotation ? handleCompleteNote : undefined}
        onMarkHandled={capabilities.canManageChanges && capabilities.canManageAnnotation ? (note => { const item = changeItemsByAnnotationId.get(note?.id); if (item) void changeSheet.markHandled([item.id]); }) : undefined}
        onRefreshScene={refreshCurrentScene}
        refreshingScene={refreshingScene}
        onRefreshAll={refreshData}
        onOpenExternal={showOpenExternal ? handleOpenExternal : null}
        onExpandElement={capabilities.canEditCanvas ? expandBoard.expandSelectedElement : null}
        onExpandBranches={capabilities.canEditCanvas ? expandBoard.expandElementBranches : null}
        expandingElement={expandBoard.expanding}
        onResumeInterruptedBoard={capabilities.canCollaborateAgent ? companion.handleResumeInterruptedBoard : null}
        onFreeCanvasChat={capabilities.canCollaborateAgent && !isPublicReview ? companion.openFreeCanvasChat : null}
        history={styles.element ? styles : history} propertyHistory={history} styleHistory={styles} historyEngine={canvasHistory.engine} historyNotice={canvasHistory.notice} onHelp={openHelp}
        scope={data.scope} cameraSession={cameraSession}
        boardMoves={boardMoves} restoreCanvas={restoreCanvas} canMoveBoards={capabilities.canEditCanvas}
        canWriteAnnotation={capabilities.canWriteAnnotation} canCollaborateAgent={capabilities.canCollaborateAgent} canManageScenarios={capabilities.canManageScenarios}
        cameraOrigin={cameraOrigin.current} initialView={current.id === model.initialGroup ? data.layout?.view : undefined}
        changeSheetTrigger={showChangeSheetEntry ? <ChangeSheetToolbarButton
          count={backlogItems.length}
          open={changeSheet.open}
          hasError={hasChangeSheetError}
          onToggle={() => changeSheet.toggleOpen()}
        /> : null} />
      {!drawerLayout && hasInspector && !inspectorPinned && (
        <MotionPanel id="canvas-inspector" panelRef={inspectorRef}
          className="desktop-panel desktop-panel--floating"
          preset={MOTION_PRESETS.panelFloating}
          visible={inspectorVisible && !floatingHidden}>
          <LayoutPanel padding={0} isScrollable={false} role="complementary" label="检查器"
            className="desktop-panel-surface workspace-inspector">
            <PanelClose.Provider value={inspectorActions}>{inspector}</PanelClose.Provider>
          </LayoutPanel>
        </MotionPanel>
      )}
    </WorkspaceShell>
  );
}

function CanvasApp() {
  const state = useCanvasData();
  if (state.authRequired) return <PublicAuthGate onSubmit={state.submitAuthToken} error={state.authError} pending={state.authPending} />;
  if (state.data) return <Workspace key={state.data.scope} data={state.data} refreshData={state.refresh} agents={state.agents} connectedAgents={state.connectedAgents} previews={state.previews} oversizedServices={state.oversizedServices} patchDocument={state.patchDocument} fileError={state.error} connected={state.connected} changesEventKey={state.changesEventKey} requirementBoardEventKey={state.requirementBoardEventKey} />;
  return <Center axis="both" minHeight="100dvh" padding={4}>
    {state.error ? <StateView kind="canvas-open-failed" diagnostic={{ project: projectSlugFromLocation(), summary: state.error }} onReload={() => window.location.reload()} onBackToProjects={() => { window.location.href = '/'; }} /> : <Text role="status">正在读取场景…</Text>}
  </Center>;
}

function App() {
  const { mode } = useSyncExternalStore(themeStore.subscribe, themeStore.getSnapshot);
  const { fontSize } = useSyncExternalStore(preferencesStore.subscribe, preferencesStore.getSnapshot);
  const slug = projectSlugFromLocation();

  return <MiYooProvider theme={canvasTheme} mode={mode}>
    <SizeProvider value={fontSize === 'standard' ? 'md' : 'lg'}>
      <ErrorBoundary kind={slug ? 'canvas-open-failed' : 'project-list-failed'} project={slug}>
        {slug ? <CanvasApp /> : <ProjectListPage />}
      </ErrorBoundary>
    </SizeProvider>
  </MiYooProvider>;
}

installInputModalityListeners(document);
document.addEventListener('DOMContentLoaded', () => {
  createRoot(document.getElementById('workspace')).render(<App />);
}, { once: true });
