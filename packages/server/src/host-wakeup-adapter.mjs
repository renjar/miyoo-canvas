import {
  authorizeOrcaBoundCaller,
  resolveBatchBinding,
  resolveOrcaConnectedTarget,
} from './host-wakeup-bindings.mjs';
import { canReplayHostDelivery } from './host-wakeup-receipts.mjs';
import { expectedOrcaAgentId } from './runtime-utils.mjs';

const SUPPORTED_HOSTS = new Set(['orca', 'custom-adapter']);

export function failResult(reason, message, { definiteNotSent = true, unconfirmed = false, ...extra } = {}) {
  return { ok: false, definiteNotSent, unconfirmed, reason, message, ...extra };
}

export const ORCA_ADAPTER_CAPABILITIES = Object.freeze({
  defaultHost: 'orca',
  supportsHost(host) {
    return host === 'orca';
  },
  isWakeableAgent(agent) {
    return Boolean(agent?.sessionId);
  },
  resolveConnectedTarget: resolveOrcaConnectedTarget,
  resolveBatchBinding(params) {
    return resolveBatchBinding(params);
  },
  hasTargetAddress(routing) {
    return Boolean(routing?.targetAddress ?? routing?.sessionId);
  },
  getTargetCacheKey(routing) {
    const addr = routing?.targetAddress ?? routing?.sessionId ?? null;
    return addr ? `${addr}:${routing?.environment ?? ''}` : null;
  },
  matchesDeliveryReceipt(receipt, routing) {
    const addr = routing?.targetAddress ?? routing?.sessionId ?? null;
    if (!addr) return true;
    if (!receipt) return false;
    return receipt.targetAddress === addr || receipt.sessionId === addr;
  },
  buildReceiptTarget(routing) {
    const isBot = routing.kind === 'bot';
    const addr = routing.targetAddress ?? routing.sessionId ?? null;
    return {
      host: routing.host,
      kind: isBot ? 'bot' : 'session',
      botId: isBot ? (routing.botId ?? null) : null,
      targetAddress: addr,
      sessionId: isBot ? null : (routing.targetAddress ?? routing.sessionId ?? null),
      agentId: routing.agentId,
      environment: routing.environment ?? null,
      now: Boolean(routing.now || routing.mode === 'steer'),
      mode: routing.mode === 'steer' ? 'steer' : 'enqueue',
    };
  },
  canReplayDelivery(receipt, { caller, routing, payloadHash, textHash } = {}) {
    const normalizedReceipt = receipt
      ? { ...receipt, sessionId: receipt.sessionId ?? receipt.targetAddress ?? null }
      : receipt;
    return canReplayHostDelivery(normalizedReceipt, {
      caller,
      host: routing?.host,
      sessionId: routing?.targetAddress ?? routing?.sessionId ?? null,
      environment: routing?.environment ?? null,
      now: Boolean(routing?.now || routing?.mode === 'steer'),
      payloadHash,
      textHash,
    });
  },
  deriveOwnerIdentity({ batch, receipt } = {}) {
    const sessionAgentId = typeof receipt?.sessionId === 'string' && receipt.sessionId.trim()
      ? expectedOrcaAgentId(receipt.sessionId.trim())
      : null;
    const agentId = typeof batch?.agentId === 'string' && batch.agentId.trim()
      ? batch.agentId.trim()
      : sessionAgentId;
    return {
      agentId: agentId || null,
      extraFields: sessionAgentId && sessionAgentId !== agentId ? { sessionAgentId } : null,
    };
  },
  extractOwnerAgentIds(owner) {
    const ids = [];
    if (owner?.agentId) ids.push(owner.agentId);
    if (owner?.sessionAgentId) ids.push(owner.sessionAgentId);
    return ids;
  },
  canMatchBatchCandidate({ batch, trustedCaller } = {}) {
    if (!batch?.agentId) return false;
    const trustedAgentId = typeof trustedCaller?.agentId === 'string' && trustedCaller.agentId.trim()
      ? trustedCaller.agentId.trim()
      : null;
    if (trustedAgentId && batch.agentId !== trustedAgentId) return false;
    return true;
  },
  matchBatchIdentity({ batch, receipt, trustedCaller } = {}) {
    if (!batch?.agentId) return null;
    const trustedAgentId = typeof trustedCaller?.agentId === 'string' && trustedCaller.agentId.trim()
      ? trustedCaller.agentId.trim()
      : null;
    const trustedSessionId = typeof trustedCaller?.sessionId === 'string' && trustedCaller.sessionId.trim()
      ? trustedCaller.sessionId.trim()
      : null;
    if (trustedAgentId) {
      if (batch.agentId !== trustedAgentId) return null;
      if (receipt?.sessionId && receipt.sessionId !== trustedSessionId) return null;
      if (!trustedSessionId && batch.agentId.startsWith('orca-')) return null;
      return {
        ok: true,
        agentId: batch.agentId,
        agentLabel: batch.agentLabel || batch.agentId,
        host: 'orca',
        targetAddress: trustedSessionId ?? receipt?.sessionId ?? null,
        sessionId: trustedSessionId ?? receipt?.sessionId ?? null,
        environment: 'local',
        now: false,
      };
    }
    if (trustedSessionId && (receipt?.sessionId === trustedSessionId || batch.agentId === trustedSessionId)) {
      return {
        ok: true,
        agentId: batch.agentId,
        agentLabel: batch.agentLabel || batch.agentId,
        host: 'orca',
        targetAddress: trustedSessionId,
        sessionId: trustedSessionId,
        environment: 'local',
        now: false,
      };
    }
    return null;
  },
  authorizeCaller: authorizeOrcaBoundCaller,
});

export function resolveHostAdapter(hostAdapter) {
  const hasInspectTarget = typeof hostAdapter?.inspectTarget === 'function';
  const hasInspectSession = typeof hostAdapter?.inspectSession === 'function';
  const hasSendToTarget = typeof hostAdapter?.sendToTarget === 'function';
  const hasSendToBot = typeof hostAdapter?.sendToBot === 'function';
  const hasListBots = typeof hostAdapter?.listBots === 'function';
  const hasSend = typeof hostAdapter?.send === 'function';
  const cap = name => (
    typeof hostAdapter?.[name] === 'function'
      ? hostAdapter[name].bind(hostAdapter)
      : ORCA_ADAPTER_CAPABILITIES[name]
  );

  return {
    name: hostAdapter?.name ?? null,
    defaultHost: hostAdapter?.defaultHost ?? hostAdapter?.name ?? ORCA_ADAPTER_CAPABILITIES.defaultHost,
    canSend: Boolean(hostAdapter && (hasSendToTarget || hasSend || hasSendToBot)),
    canInspectTarget: Boolean(hostAdapter && (hasInspectTarget || hasInspectSession)),
    canListBots: hasListBots,
    canSendToBot: hasSendToBot,
    canEnsureBotTools: typeof hostAdapter?.ensureBotTools === 'function',
    canNotifyAcceptance: typeof hostAdapter?.notifyAcceptance === 'function',
    canBuildCoordinatorHint: typeof hostAdapter?.buildCoordinatorHint === 'function',
    supportsHost(host) {
      if (typeof hostAdapter?.supportsHost === 'function') {
        return Boolean(hostAdapter.supportsHost(host));
      }
      if (hostAdapter?.defaultHost && host === hostAdapter.defaultHost) return true;
      return SUPPORTED_HOSTS.has(host) && (!hostAdapter?.name || hostAdapter.name === host);
    },
    isWakeableAgent: cap('isWakeableAgent'),
    resolveConnectedTarget: cap('resolveConnectedTarget'),
    resolveBatchBinding: cap('resolveBatchBinding'),
    hasTargetAddress: cap('hasTargetAddress'),
    getTargetCacheKey: cap('getTargetCacheKey'),
    matchesDeliveryReceipt: cap('matchesDeliveryReceipt'),
    buildReceiptTarget: cap('buildReceiptTarget'),
    canReplayDelivery: cap('canReplayDelivery'),
    deriveOwnerIdentity: cap('deriveOwnerIdentity'),
    extractOwnerAgentIds: cap('extractOwnerAgentIds'),
    canMatchBatchCandidate: cap('canMatchBatchCandidate'),
    matchBatchIdentity: cap('matchBatchIdentity'),
    authorizeCaller: cap('authorizeCaller'),
    inspectTarget(routing) {
      if (routing?.kind === 'bot' && !hasInspectTarget) {
        return Promise.resolve({ ok: true, verified: false, kind: 'bot' });
      }
      if (hasInspectTarget) return hostAdapter.inspectTarget(routing);
      if (hasInspectSession) {
        return hostAdapter.inspectSession({
          sessionId: routing?.targetAddress ?? routing?.sessionId,
          environment: routing?.environment,
        });
      }
      return Promise.resolve({ ok: true, verified: false });
    },
    sendToTarget(routing, { text, retryRequestId = null, mode = undefined, subject = undefined, type = undefined } = {}) {
      const explicitMode = mode !== undefined ? mode : routing?.mode;
      const effectiveMode = explicitMode === 'steer' ? 'steer' : 'enqueue';
      if (hasSendToTarget) {
        return hostAdapter.sendToTarget(routing, {
          text,
          retryRequestId,
          ...(explicitMode !== undefined ? { mode: effectiveMode } : {}),
          ...(subject !== undefined ? { subject } : {}),
          ...(type !== undefined ? { type } : {}),
        });
      }
      if (routing?.kind === 'bot') {
        if (!hasSendToBot) {
          return Promise.resolve(failResult('channel_unavailable', '当前宿主适配器不支持向总管投递消息'));
        }
        return hostAdapter.sendToBot({
          botId: routing.botId ?? null,
          targetAddress: routing.targetAddress ?? null,
          subject,
          text,
          type,
          mode: effectiveMode,
          retryRequestId,
          environment: routing.environment ?? null,
        });
      }
      return hostAdapter.send({
        sessionId: routing?.targetAddress ?? routing?.sessionId,
        text,
        environment: routing?.environment ?? null,
        now: Boolean(routing?.now || effectiveMode === 'steer'),
        ...(explicitMode !== undefined ? { mode: effectiveMode } : {}),
        retryRequestId,
      });
    },
    canWaitForRequest: typeof hostAdapter?.waitForRequest === 'function',
    canReadSession: typeof hostAdapter?.readSession === 'function',
    canLaunchSession: typeof hostAdapter?.launchSession === 'function',
    ...Object.fromEntries(['waitForRequest', 'readSession', 'listSessions', 'listProjectSessions', 'resolveWorktree', 'getLaunchCapability', 'listInstalledAgents', 'listAgentModels', 'launchSession', 'renameChatSession', 'listBots', 'getBotAvatar', 'sendToBot', 'ensureBotTools', 'notifyAcceptance', 'buildCoordinatorHint', 'createCheckpoint', 'rollbackCheckpoint', 'cleanupCheckpoint'].map(fn => [fn, typeof hostAdapter?.[fn] === 'function' ? hostAdapter[fn].bind(hostAdapter) : null])),
  };
}
