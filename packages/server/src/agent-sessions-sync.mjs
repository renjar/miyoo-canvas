// @ts-check
import { formatErrorMessage } from '@miyoo/schema/errors';
import { findSessionByAgentId } from './agent-sessions.mjs';
import { expectedOrcaAgentId, extractOrcaSessionTitle } from './host-wakeup.mjs';
import { reconcileOrphanBuildingBoards } from './orca-presence-observer.mjs';
import { normalizeOrcaSessionId } from './orca-workspace.mjs';
import { DONE_LINGER_TTL_MS } from './presence.mjs';

const ORCA_CLIENT_ACTIVE_WINDOW_MS = 15_000;
const GRACEFUL_SETTLED_ORCA_STATES = new Set(['done', 'completed', 'idle']);
const IMMEDIATE_SETTLED_ORCA_STATES = new Set(['error', 'stopped']);
export const ALL_SETTLED_ORCA_STATES = new Set([...GRACEFUL_SETTLED_ORCA_STATES, ...IMMEDIATE_SETTLED_ORCA_STATES]);

/** @param {string} scope @param {unknown} error */
export function logSessionError(scope, error) {
  console.warn(`[miyoo-agent-sessions] ${scope}: ${formatErrorMessage(error)}`);
}

const extractTitleDynamic = /** @type {(item: any, sid?: string | null) => string | null} */ (extractOrcaSessionTitle);

/**
 * 将宿主返回的 Orca 会话数组规整为 sessionId -> meta 映射。
 * @param {any[]} agents
 * @returns {Map<string, { title: string | null, provider: string | null, state: string | null }>}
 */
export function parseOrcaSessionsMeta(agents) {
  const nextMeta = new Map();
  for (const item of agents) {
    const sid = normalizeOrcaSessionId(
      item?.orcaSessionId ?? item?.chatSessionId ?? item?.sessionId ?? item?.id,
    );
    if (!sid) continue;
    nextMeta.set(sid, {
      title: extractTitleDynamic(item, sid) ?? null,
      provider: typeof item.agent === 'string'
        ? item.agent
        : (typeof item.provider === 'string' ? item.provider : null),
      state: typeof item.state === 'string' ? item.state.trim().toLowerCase() : null,
    });
  }
  return nextMeta;
}

/**
 * 汇总当前已知的 agentId -> orcaSessionId 映射。
 * @param {{ liveCandidates: any[], sessionDoc: any, observedSessionByAgentId: Map<string, string>, prevMeta: Map<string, any>, nextMeta: Map<string, any> }} input
 * @returns {Map<string, string>}
 */
function buildSessionIdByAgentMap({ liveCandidates, sessionDoc, observedSessionByAgentId, prevMeta, nextMeta }) {
  const sidByAgentId = new Map(observedSessionByAgentId);
  for (const candidate of liveCandidates) {
    const sid = normalizeOrcaSessionId(candidate?.sessionId);
    if (sid && candidate?.agentId) {
      sidByAgentId.set(candidate.agentId, sid);
      observedSessionByAgentId.set(candidate.agentId, sid);
    }
  }
  for (const persisted of Object.values(sessionDoc?.sessions ?? {})) {
    const sid = normalizeOrcaSessionId(persisted?.sessionId);
    if (sid && persisted?.agentId) sidByAgentId.set(persisted.agentId, sid);
  }
  for (const sid of new Set([...prevMeta.keys(), ...nextMeta.keys()])) {
    const fallbackId = expectedOrcaAgentId(sid);
    if (fallbackId && !sidByAgentId.has(fallbackId)) sidByAgentId.set(fallbackId, sid);
  }
  return sidByAgentId;
}

/**
 * 构造平滑结束的在线态载荷（保留定位字段、清理构建租约）。
 * @param {any} live
 */
function buildDonePresencePayload(live) {
  const liveTargets = Array.isArray(live.targets) ? live.targets : [];
  const cleanedTargets = liveTargets.length > 0
    ? liveTargets
        .filter((/** @type {any} */ t) => t && t.action !== 'idle')
        .map((/** @type {any} */ { expiresAt: _expiresAt, buildingLease: _bl, leaseStartedAt: _ls, ...rest }) => ({
          ...rest,
          action: 'done',
          ttlMs: DONE_LINGER_TTL_MS,
        }))
    : undefined;
  return {
    agentId: live.agentId,
    name: live.name,
    ...(live.color ? { color: live.color } : {}),
    ...(live.agentType ? { agentType: live.agentType } : {}),
    ...(live.sessionTitle ? { sessionTitle: live.sessionTitle } : {}),
    ...(live.boardId ? { boardId: live.boardId } : {}),
    ...(live.sceneId ? { sceneId: live.sceneId } : {}),
    ...(live.selector ? { selector: live.selector } : {}),
    ...(live.anchor ? { anchor: live.anchor } : {}),
    ...(live.x !== undefined ? { x: live.x } : {}),
    ...(live.y !== undefined ? { y: live.y } : {}),
    ...(live.route ? { route: live.route } : {}),
    ...(cleanedTargets && cleanedTargets.length > 0 ? { targets: cleanedTargets } : {}),
    action: 'done',
    ttlMs: DONE_LINGER_TTL_MS,
  };
}

/**
 * 维护项目的 Orca 同步定时器、启动中临时会话状态、在线态收尾与孤立构建画板对账。
 * @param {{
 *   effectiveDescDir: string | null,
 *   agentRegistry: any,
 *   hostAdapter: any,
 *   directManager: any,
 *   presenceHub: any,
 *   layoutGuard: any,
 *   hasActiveClients: (() => boolean) | null,
 *   syncIntervalMs: number,
 *   orphanReconcileDelayMs: number,
 *   getCachedDoc: () => any,
 *   getOrcaMeta: () => Map<string, any>,
 *   getLastOrcaSyncAt: () => number,
 *   refreshFromOrca: (opts?: { force?: boolean }) => Promise<any>,
 *   snapshot: () => any,
 *   broadcastAgents?: ((snap: any) => void) | null,
 * }} deps
 */
export function createAgentSessionsPresenceSync(deps) {
  const {
    effectiveDescDir, agentRegistry, hostAdapter, directManager, presenceHub, layoutGuard,
    hasActiveClients, syncIntervalMs, orphanReconcileDelayMs,
    getCachedDoc, getOrcaMeta, getLastOrcaSyncAt, refreshFromOrca, snapshot, broadcastAgents,
  } = deps;

  /** @type {ReturnType<typeof setTimeout> | null} */
  let syncTimer = null;
  /** @type {ReturnType<typeof setTimeout> | null} */
  let orphanReconcileTimer = null;
  let lastClientActivityAt = 0;
  let closed = false;
  /** @type {Map<string, any>} */
  const launchingSessions = new Map();
  /** @type {Map<string, ReturnType<typeof setTimeout>>} */
  const launchingTimers = new Map();
  /** @type {Map<string, string>} */
  const observedSessionByAgentId = new Map();
  /** @type {Set<string>} */
  const pendingEndedAgentIds = new Set();

  /** @param {Iterable<string> | null} [extraEndedAgentIds] */
  async function reconcileOrphanBuilding(extraEndedAgentIds = null) {
    if (!effectiveDescDir) return { cleanedBoardIds: [], interruptedBoardIds: [] };
    const ended = new Set(pendingEndedAgentIds);
    pendingEndedAgentIds.clear();
    if (Array.isArray(extraEndedAgentIds) || extraEndedAgentIds instanceof Set) {
      for (const id of extraEndedAgentIds) {
        if (typeof id === 'string' && id.trim()) ended.add(id.trim());
      }
    }
    const reconcileDynamic = /** @type {(args: Record<string, any>) => Promise<any>} */ (reconcileOrphanBuildingBoards);
    return reconcileDynamic({
      descDir: effectiveDescDir,
      presenceHub,
      layoutGuard,
      endedAgentIds: ended.size > 0 ? ended : null,
    }).catch((/** @type {unknown} */ error) => {
      logSessionError('reconcileOrphanBuilding', error);
      return { cleanedBoardIds: [], interruptedBoardIds: [] };
    });
  }

  /** @param {Iterable<string> | null} [endedAgentIds] */
  function scheduleOrphanReconcile(endedAgentIds = null) {
    if (Array.isArray(endedAgentIds) || endedAgentIds instanceof Set) {
      for (const id of endedAgentIds) {
        if (typeof id === 'string' && id.trim()) pendingEndedAgentIds.add(id.trim());
      }
    }
    if (closed || !effectiveDescDir) return;
    if (orphanReconcileDelayMs <= 0) {
      void reconcileOrphanBuilding();
      return;
    }
    if (orphanReconcileTimer) clearTimeout(orphanReconcileTimer);
    orphanReconcileTimer = setTimeout(() => {
      orphanReconcileTimer = null;
      if (!closed) void reconcileOrphanBuilding();
    }, orphanReconcileDelayMs);
    orphanReconcileTimer.unref?.();
  }

  function isClientActive(now = Date.now()) {
    if (typeof hasActiveClients === 'function') return Boolean(hasActiveClients());
    return lastClientActivityAt > 0 && (now - lastClientActivityAt) < ORCA_CLIENT_ACTIVE_WINDOW_MS;
  }

  function stopSyncTimer() {
    if (syncTimer) {
      clearTimeout(syncTimer);
      syncTimer = null;
    }
  }

  function scheduleSyncTick() {
    if (closed || syncTimer || typeof hostAdapter?.listSessions !== 'function') return;
    if (!isClientActive()) {
      stopSyncTimer();
      return;
    }
    syncTimer = setTimeout(() => {
      syncTimer = null;
      if (closed || !isClientActive()) {
        stopSyncTimer();
        return;
      }
      void refreshFromOrca({ force: false })
        .catch((/** @type {unknown} */ error) => logSessionError('scheduleSyncTick-refresh', error))
        .finally(() => {
          if (!closed && isClientActive()) scheduleSyncTick();
        });
    }, syncIntervalMs);
    syncTimer.unref?.();
  }

  function noteClientActivity() {
    lastClientActivityAt = Date.now();
    if (typeof hostAdapter?.listSessions !== 'function') return;
    if (!isClientActive(lastClientActivityAt)) {
      stopSyncTimer();
      return;
    }
    if (lastClientActivityAt - getLastOrcaSyncAt() >= syncIntervalMs) {
      void refreshFromOrca({ force: false })
        .catch((/** @type {unknown} */ error) => logSessionError('noteClientActivity-refresh', error));
    }
    scheduleSyncTick();
  }

  /**
   * 对比前后 Orca 会话元信息，对已结束且无活跃批次的 Agent 收尾在线态。
   * @param {Map<string, any>} prevMeta
   * @param {Map<string, any>} nextMeta
   */
  function settleFinishedOrcaPresence(prevMeta, nextMeta) {
    if (!presenceHub || typeof presenceHub.snapshot !== 'function' || typeof presenceHub.upsert !== 'function') return 0;
    const livePresence = presenceHub.snapshot()?.agents ?? [];
    if (!livePresence.length) return 0;
    const sidByAgentId = buildSessionIdByAgentMap({
      liveCandidates: agentRegistry.listRoutingCandidates(),
      sessionDoc: getCachedDoc(),
      observedSessionByAgentId,
      prevMeta,
      nextMeta,
    });
    let settled = 0;
    let needsOrphanReconcile = false;
    const endedAgentIds = new Set();

    for (const live of livePresence) {
      if (!live?.agentId || live.action === 'done' || live.action === 'idle') continue;
      const liveTargets = Array.isArray(live.targets) ? live.targets : [];
      const hasActiveChangeTarget = liveTargets.some((/** @type {any} */ t) => t && t.itemId && t.action !== 'done' && t.action !== 'idle');
      if (live.batchId || live.itemId || hasActiveChangeTarget) continue;
      const sid = sidByAgentId.get(live.agentId);
      if (!sid || directManager?.hasActiveForSession?.(sid)) continue;

      const nextInfo = nextMeta.get(sid);
      const nextState = nextInfo?.state ?? null;
      if (!nextInfo || IMMEDIATE_SETTLED_ORCA_STATES.has(nextState)) {
        if (presenceHub.removeIfPresent?.(live.agentId)) {
          settled += 1;
          needsOrphanReconcile = true;
          endedAgentIds.add(live.agentId);
        }
        if (!nextInfo) observedSessionByAgentId.delete(live.agentId);
        continue;
      }
      if (nextState === 'working') {
        presenceHub.touchAgent?.(live.agentId, { ttlMs: 15_000 });
        continue;
      }
      if (!GRACEFUL_SETTLED_ORCA_STATES.has(nextState)) continue;
      try {
        presenceHub.upsert(buildDonePresencePayload(live));
        settled += 1;
        needsOrphanReconcile = true;
        endedAgentIds.add(live.agentId);
      } catch (error) {
        logSessionError('settleFinishedOrcaPresence-upsert', error);
      }
    }
    if (needsOrphanReconcile) scheduleOrphanReconcile(endedAgentIds);
    return settled;
  }

  /** @param {string} agentId @param {string | null} [sessionId] */
  function handleAgentHeartbeat(agentId, sessionId = null) {
    if (!presenceHub || !agentId) return false;
    const sid = normalizeOrcaSessionId(sessionId) ?? observedSessionByAgentId.get(agentId) ?? null;
    if (sid) {
      observedSessionByAgentId.set(agentId, sid);
      const state = getOrcaMeta().get(sid)?.state ?? null;
      if (state && ALL_SETTLED_ORCA_STATES.has(state)) return false;
    }
    return Boolean(presenceHub.touchBuildingLeases?.(agentId));
  }

  /** @param {string} agentId */
  function handleAgentRemoved(agentId) {
    if (!agentId) return false;
    const sid = observedSessionByAgentId.get(agentId) ?? findSessionByAgentId(getCachedDoc(), agentId)?.sessionId ?? null;
    if (sid && getOrcaMeta().get(sid)?.state === 'working') return false;
    const removed = Boolean(presenceHub?.removeIfPresent?.(agentId));
    scheduleOrphanReconcile([agentId]);
    return removed;
  }

  /** @param {string} sid */
  function clearLaunchingTimer(sid) {
    const timer = launchingTimers.get(sid);
    if (timer) {
      clearTimeout(timer);
      launchingTimers.delete(sid);
    }
  }

  /** @param {any[]} [liveCandidates] */
  function pruneLaunching(liveCandidates = []) {
    const now = Date.now();
    const liveSids = new Set(liveCandidates.map(item => normalizeOrcaSessionId(item?.sessionId)).filter(Boolean));
    let removed = false;
    for (const [sid, info] of launchingSessions.entries()) {
      if (!info || info.expiresAt <= now || liveSids.has(sid)) {
        launchingSessions.delete(sid);
        clearLaunchingTimer(sid);
        removed = true;
      }
    }
    return removed;
  }

  /** @param {string} sessionId @param {Record<string, any>} [meta] */
  function markLaunching(sessionId, meta = {}) {
    const sid = normalizeOrcaSessionId(sessionId);
    if (!sid) return;
    const now = Date.now();
    const expiresAt = Number.isFinite(meta.expiresAt) ? meta.expiresAt : (now + 45_000);
    launchingSessions.set(sid, { startedAt: now, ...meta, expiresAt });
    clearLaunchingTimer(sid);
    const timer = setTimeout(() => {
      launchingTimers.delete(sid);
      if (pruneLaunching(agentRegistry.listRoutingCandidates())) broadcastAgents?.(snapshot());
    }, Math.max(1, expiresAt - now + 10));
    timer.unref?.();
    launchingTimers.set(sid, timer);
  }

  /** @param {string} sessionId */
  function clearLaunching(sessionId) {
    const sid = normalizeOrcaSessionId(sessionId);
    if (!sid) return false;
    const existed = launchingSessions.delete(sid);
    clearLaunchingTimer(sid);
    if (existed) broadcastAgents?.(snapshot());
    return existed;
  }

  function close() {
    closed = true;
    stopSyncTimer();
    if (orphanReconcileTimer) {
      clearTimeout(orphanReconcileTimer);
      orphanReconcileTimer = null;
    }
    for (const timer of launchingTimers.values()) clearTimeout(timer);
    launchingTimers.clear();
    launchingSessions.clear();
    observedSessionByAgentId.clear();
  }

  return {
    launchingSessions,
    observedSessionByAgentId,
    reconcileOrphanBuilding,
    noteClientActivity,
    settleFinishedOrcaPresence,
    handleAgentHeartbeat,
    handleAgentRemoved,
    pruneLaunching,
    markLaunching,
    clearLaunching,
    close,
  };
}
