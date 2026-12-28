import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  BOT_PICKER_PREF_KEY,
  buildSelectBotPayload,
  filterOnlineBots,
  isOnlineBot,
  loadSelectedBotPreference,
  normalizeBotDescriptors,
  normalizeFetchBotsResult,
  resolveBotScopeKey,
  resolveBotStatusMeta,
  resolveDefaultBot,
  resolveEffectivePickerView,
  resolveInitialPickerView,
  resolveSelectedBotId,
  resolveServerBotId,
  sanitizeBotAvatarUrl,
  saveSelectedBotPreference,
} from '../../src/agents/agent-launch-model.mjs';
import { loadBundledModule } from '../helpers/esbuild-test-helper.mjs';

function memoryStorage() {
  const map = new Map();
  return {
    getItem: key => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => { map.set(key, String(value)); },
    removeItem: key => { map.delete(key); },
  };
}

const SAMPLE_BOTS = [
  {
    id: 'bot-design',
    host: 'custom-hub',
    name: '设计助手',
    avatarUrl: '/api/bots/avatar?id=bot-design',
    description: '负责视觉与交互评审',
    status: 'online',
    targetAddress: 'hub://bots/design',
  },
  {
    id: 'bot-qa',
    host: 'generic-runner',
    name: 'QA Bot',
    avatarUrl: '',
    description: '回归检查与边界提示',
    status: 'busy',
    targetAddress: 'runner://bots/qa',
  },
  {
    id: 'bot-unsafe',
    host: 'generic-runner',
    name: 'Fallback Bot',
    avatarUrl: 'javascript:alert(1)',
    description: '头像地址非法时退回首字母',
    status: 'offline',
    targetAddress: 'runner://bots/fallback',
  },
];

const BASE_LAUNCH_STATE = {
  available: true,
  defaultAgentId: 'codex',
  agents: [
    { id: 'codex', name: 'Codex', isDefault: true },
    { id: 'claude', name: 'Claude', isDefault: false },
  ],
  modelsByAgent: {
    codex: [{ id: 'gpt-5', label: 'GPT-5', isDefault: true, efforts: [{ value: 'high', label: 'High' }] }],
  },
  modelsLoadingByAgent: {},
  modelsErrorByAgent: {},
  launching: false,
  ensureModels: async () => [],
  launchSession: async () => ({ ok: true }),
};

test('[纯函数] #233 BotDescriptor 规整、头像地址安全校验、状态映射与按项目/场景偏好持久化', () => {
  assert.equal(sanitizeBotAvatarUrl('/api/bots/avatar?id=1', '/'), '/api/bots/avatar?id=1');
  assert.equal(sanitizeBotAvatarUrl('/api/agents/bots/avatar?id=1', '/my-proj/'), '/my-proj/api/agents/bots/avatar?id=1');
  assert.equal(sanitizeBotAvatarUrl('/my-proj/api/agents/bots/avatar?id=1', '/my-proj/'), '/my-proj/api/agents/bots/avatar?id=1');
  assert.equal(sanitizeBotAvatarUrl('https://example.com/bot.png'), 'https://example.com/bot.png');
  assert.equal(sanitizeBotAvatarUrl('data:image/png;base64,iVBORw0KGgo='), 'data:image/png;base64,iVBORw0KGgo=');
  assert.equal(sanitizeBotAvatarUrl('//evil.example/a.png'), null);
  assert.equal(sanitizeBotAvatarUrl('javascript:alert(1)'), null);
  assert.equal(sanitizeBotAvatarUrl('data:image/svg+xml;base64,PHN2Zz4='), null);
  assert.equal(sanitizeBotAvatarUrl('   '), null);

  assert.deepEqual(resolveBotStatusMeta('available'), { status: 'available', variant: 'success', label: '在线' });
  assert.deepEqual(resolveBotStatusMeta('online'), { status: 'online', variant: 'success', label: '在线' });
  assert.deepEqual(resolveBotStatusMeta('busy'), { status: 'busy', variant: 'accent', label: '忙碌' });
  assert.deepEqual(resolveBotStatusMeta('away'), { status: 'away', variant: 'warning', label: '离开' });
  assert.deepEqual(resolveBotStatusMeta('error'), { status: 'error', variant: 'error', label: '异常' });
  assert.deepEqual(resolveBotStatusMeta('unknown-state'), { status: 'offline', variant: 'neutral', label: '未知' });

  const normalized = normalizeBotDescriptors([
    ...SAMPLE_BOTS,
    SAMPLE_BOTS[0],
    { id: '  ', name: 'Ignored' },
    null,
  ], { pathname: '/demo-slug/' });
  assert.equal(normalized.length, 3, '应过滤空 id / 非对象并按 id 去重');
  assert.equal(normalized[0].avatarUrl, '/demo-slug/api/bots/avatar?id=bot-design');
  assert.equal(normalized[0].initial, '设');
  assert.equal(normalized[0].raw, SAMPLE_BOTS[0]);
  assert.equal(normalized[1].avatarUrl, null);
  assert.equal(normalized[1].initial, 'Q');
  assert.equal(normalized[2].avatarUrl, null, '非法协议头像地址必须被过滤以退回首字母');
  assert.equal(normalized[2].initial, 'F');

  const store = memoryStorage();
  const scopeA = resolveBotScopeKey('proj-1', 'grp-home');
  const scopeB = resolveBotScopeKey('proj-1', ':overview');
  assert.equal(scopeA, 'proj-1::grp-home');
  assert.equal(scopeB, 'proj-1:::project');

  saveSelectedBotPreference(store, scopeA, 'bot-qa');
  saveSelectedBotPreference(store, scopeB, 'bot-design');
  assert.equal(loadSelectedBotPreference(store, scopeA), 'bot-qa');
  assert.equal(loadSelectedBotPreference(store, scopeB), 'bot-design');
  assert.equal(resolveSelectedBotId(normalized, 'bot-unsafe', 'bot-qa', 'bot-design'), 'bot-unsafe', '受控 selectedBotId 优先级最高');
  assert.equal(resolveSelectedBotId(normalized, null, 'bot-qa', 'bot-design'), 'bot-qa', '未传受控值时回退到场景记忆');
  assert.equal(resolveSelectedBotId(normalized, null, null, 'bot-design'), 'bot-design', '本地无记忆时回退到服务端默认 Bot');
  assert.equal(resolveSelectedBotId(normalized, 'missing', 'missing', 'missing'), null);

  const fetched = normalizeFetchBotsResult({
    ok: true,
    bots: SAMPLE_BOTS,
    selectedBot: { botId: 'bot-design' },
    sceneBots: { 'grp-pay': { botId: 'bot-qa' } },
  });
  assert.equal(resolveServerBotId({ ...fetched, groupId: 'grp-pay' }), 'bot-qa');
  assert.equal(resolveServerBotId({ ...fetched, groupId: 'grp-other' }), 'bot-design');
  assert.deepEqual(normalizeFetchBotsResult({ ok: false, bots: SAMPLE_BOTS }), { bots: [], selectedBot: null, sceneBots: null });
  assert.deepEqual(buildSelectBotPayload(normalized[0], 'grp-pay'), {
    host: 'custom-hub',
    botId: 'bot-design',
    targetAddress: 'hub://bots/design',
    groupId: 'grp-pay',
  });

  store.setItem(BOT_PICKER_PREF_KEY, '{broken');
  assert.equal(loadSelectedBotPreference(store, scopeA), null);
});

test('[SSR] #233 第一层统一列表合并在线 Bot（置顶无副标题无绿点）与已连接会话（对勾互斥），第二层 create 彻底不含 Bot', async () => {
  const { AgentPickerPanel } = await loadBundledModule('src/agents/agent-picker-popover.jsx', { shimReactDom: true });

  const botsWithPausedAndOffline = [
    ...SAMPLE_BOTS,
    {
      id: 'bot-paused',
      host: 'generic-runner',
      name: 'Paused Bot',
      avatarUrl: '',
      description: '已暂停不应显示',
      status: 'paused',
      targetAddress: 'runner://bots/paused',
    },
  ];

  // 1) 第一层统一列表：在线 Bot 置顶（过滤 offline / paused）、无副标题无状态点、与已连接会话共用分隔线且选中对勾互斥
  const unifiedHtml = renderToStaticMarkup(React.createElement(AgentPickerPanel, {
    view: 'sessions',
    launchState: BASE_LAUNCH_STATE,
    agents: [{ agentId: 's-1', name: 'Codex', canWake: true }],
    bots: botsWithPausedAndOffline,
    selectedBotId: 'bot-design',
    selectedAgentId: 's-1',
    confirmLabel: '新建会话',
    onConfirmLaunch: async () => ({ ok: true }),
    onViewChange: () => {},
  }));

  assert.match(unifiedHtml, /data-agent-picker-active-view="sessions"/);
  assert.match(unifiedHtml, /data-testid="agent-session-list"/);
  const botIdx = unifiedHtml.indexOf('data-bot-id="bot-design"');
  const dividerIdx = unifiedHtml.indexOf('data-testid="agent-picker-section-divider"');
  const sessionIdx = unifiedHtml.indexOf('data-agent-pick="s-1"');
  const createTriggerIdx = unifiedHtml.indexOf('data-testid="agent-create-session-trigger"');
  assert.ok(botIdx > 0 && dividerIdx > botIdx && sessionIdx > dividerIdx && createTriggerIdx > sessionIdx, '第一层列表顺序应为：在线 Bot → 分隔线 → 已连接会话 → 新建会话');
  assert.match(unifiedHtml, /data-bot-id="bot-design"[^>]*data-selected="true"/);
  assert.match(unifiedHtml, /data-bot-id="bot-qa"/);
  assert.doesNotMatch(unifiedHtml, /data-bot-id="bot-unsafe"/, 'offline Bot 不应出现在第一层列表');
  assert.doesNotMatch(unifiedHtml, /data-bot-id="bot-paused"/, 'paused Bot 不应出现在第一层列表');
  assert.match(unifiedHtml, /src="\/api\/bots\/avatar\?id=bot-design"/);
  assert.match(unifiedHtml, /class="agent-picker-bot-avatar-initial">Q</);
  assert.doesNotMatch(unifiedHtml, /agent-picker-bot-desc|负责视觉与交互评审|回归检查与边界提示/, '第一层 Bot 行不渲染底部副标题介绍');
  assert.doesNotMatch(unifiedHtml, /agent-picker-bot-status|aria-label="在线"|aria-label="忙碌"/, '第一层 Bot 行不渲染状态点');
  assert.doesNotMatch(unifiedHtml, /data-agent-pick="s-1"[^>]*data-target-selected="true"/, '当前选了 Bot 时普通会话行不亮对勾');

  // 切回普通会话（selectedBotId=null, selectedAgentId='s-1'）时，会话行亮对勾而 Bot 行不亮对勾
  const sessionSelectedHtml = renderToStaticMarkup(React.createElement(AgentPickerPanel, {
    view: 'sessions',
    launchState: BASE_LAUNCH_STATE,
    agents: [{ agentId: 's-1', name: 'Codex', canWake: true }],
    bots: SAMPLE_BOTS,
    selectedBotId: null,
    selectedAgentId: 's-1',
    onViewChange: () => {},
  }));
  assert.match(sessionSelectedHtml, /data-agent-pick="s-1"[^>]*data-target-selected="true"/);
  assert.doesNotMatch(sessionSelectedHtml, /data-bot-id="bot-design"[^>]*data-selected="true"/);

  // 仅存在在线 Bot、0 已连接会话且无本机 CLI 时，仍留在第一层 sessions 视图展示在线 Bot，不渲染多余分隔线
  const botOnlyHtml = renderToStaticMarkup(React.createElement(AgentPickerPanel, {
    view: 'sessions',
    launchState: null,
    agents: [],
    bots: [SAMPLE_BOTS[1]],
    canCreate: false,
  }));
  assert.match(botOnlyHtml, /data-agent-picker-active-view="sessions"/);
  assert.match(botOnlyHtml, /QA Bot/);
  assert.doesNotMatch(botOnlyHtml, /agent-picker-section-divider/, '只有 Bot 无普通会话时不渲染分隔线');

  // 通过 catalog.bots / sceneBots / selectedBot 注入在第一层统一列表中命中场景记忆 Bot
  const catalogBotsHtml = renderToStaticMarkup(React.createElement(AgentPickerPanel, {
    view: 'sessions',
    launchState: BASE_LAUNCH_STATE,
    currentGroupId: 'grp-pay',
    catalog: {
      bots: [
        { ...SAMPLE_BOTS[0], status: 'available' },
        SAMPLE_BOTS[1],
      ],
      selectedBot: { botId: 'bot-design' },
      sceneBots: { 'grp-pay': { botId: 'bot-qa' } },
    },
  }));
  assert.match(catalogBotsHtml, /data-agent-picker-active-view="sessions"/);
  assert.match(catalogBotsHtml, /data-bot-id="bot-design"[^>]*data-bot-status="available"/);
  assert.match(catalogBotsHtml, /data-bot-id="bot-qa"[^>]*data-selected="true"/);

  // 通过 storage 记住当前项目/场景上次选中的 Bot
  const store = memoryStorage();
  saveSelectedBotPreference(store, resolveBotScopeKey('proj-x', 'grp-pay'), 'bot-qa');
  const rememberedHtml = renderToStaticMarkup(React.createElement(AgentPickerPanel, {
    view: 'sessions',
    launchState: BASE_LAUNCH_STATE,
    bots: SAMPLE_BOTS,
    projectId: 'proj-x',
    currentGroupId: 'grp-pay',
    storage: store,
  }));
  assert.match(rememberedHtml, /data-bot-id="bot-qa"[^>]*data-selected="true"/);

  // 2) 第二层 create 视图：彻底不含 Bot 入口，← 返回按钮固定在左侧最顶部 .agent-picker-rail-top
  const createHtml = renderToStaticMarkup(React.createElement(AgentPickerPanel, {
    view: 'create',
    launchState: BASE_LAUNCH_STATE,
    agents: [],
    bots: SAMPLE_BOTS,
    selectedBotId: 'bot-design',
    confirmLabel: '新建会话',
    onConfirmLaunch: async () => ({ ok: true }),
    onViewChange: () => {},
  }));
  assert.match(createHtml, /data-agent-picker-active-view="create"/);
  assert.doesNotMatch(createHtml, /agent-picker-bot-tab|agent-bot-list|agent-picker-bot-rail-top|agent-bot-item/, '第二层 create 视图彻底不含 Bot 入口与列表');
  const railTopIdx = createHtml.indexOf('class="agent-picker-rail-top"');
  const backIdx = createHtml.indexOf('data-testid="agent-picker-switch-sessions"');
  const providerIdx = createHtml.indexOf('data-testid="agent-launch-provider"');
  assert.ok(railTopIdx > 0 && backIdx > railTopIdx && providerIdx > backIdx, '有在线 Bot 时第二层 create 视图的 ← 返回按钮固定在左侧最顶部 .agent-picker-rail-top 且位于 Agent 图标上方');
  assert.match(createHtml, /data-testid="agent-launch-models"/);
  assert.match(createHtml, /data-testid="agent-launch-effort"/);
  assert.match(createHtml, /data-testid="agent-launch-submit"/);
});

test('[SSR] #233 无可用 Bot 或宿主不支持时无感回退纯会话/新建会话视图，默认优先解析在线 Bot 且不污染无 Bot 场景', async () => {
  const { AgentPickerPanel } = await loadBundledModule('src/agents/agent-picker-popover.jsx', { shimReactDom: true });

  const emptyBotsHtml = renderToStaticMarkup(React.createElement(AgentPickerPanel, {
    view: 'create',
    launchState: BASE_LAUNCH_STATE,
    bots: [],
    storage: memoryStorage(),
  }));
  assert.doesNotMatch(emptyBotsHtml, /agent-picker-bot-tab|agent-bot-list|agent-picker-bot-rail-top|agent-bot-item/);
  assert.match(emptyBotsHtml, /data-testid="agent-launch-models"/);
  assert.match(emptyBotsHtml, /data-provider-id="codex"[^>]*data-selected="true"/);

  const unsupportedHtml = renderToStaticMarkup(React.createElement(AgentPickerPanel, {
    view: 'sessions',
    launchState: BASE_LAUNCH_STATE,
    agents: [{ agentId: 's-1', name: 'Codex', canWake: true }],
    adapter: { id: 'custom-host' },
    storage: memoryStorage(),
  }));
  assert.doesNotMatch(unsupportedHtml, /agent-bot-item|agent-picker-section-divider/);
  assert.match(unsupportedHtml, /data-agent-pick="s-1"/);

  const emptyCatalogAndNoCliHtml = renderToStaticMarkup(React.createElement(AgentPickerPanel, {
    view: 'create',
    launchState: null,
    catalog: { bots: [] },
    storage: memoryStorage(),
  }));
  assert.doesNotMatch(emptyCatalogAndNoCliHtml, /agent-picker-bot-tab|agent-bot-list|agent-bot-item/);
  assert.match(emptyCatalogAndNoCliHtml, /data-testid="agent-picker-unavailable"/);

  // isOnlineBot / filterOnlineBots / resolveDefaultBot 优先级校验
  assert.equal(isOnlineBot({ id: 'a', status: 'available' }), true);
  assert.equal(isOnlineBot({ id: 'b', status: 'busy' }), true);
  assert.equal(isOnlineBot({ id: 'c', status: 'offline' }), false);
  assert.equal(isOnlineBot({ id: 'd', status: 'paused' }), false);
  assert.equal(isOnlineBot({ id: 'e', status: 'available', paused: true }), false);
  assert.equal(filterOnlineBots(normalizeBotDescriptors(SAMPLE_BOTS)).map(b => b.id).join(','), 'bot-design,bot-qa');

  assert.equal(
    resolveDefaultBot({
      bots: SAMPLE_BOTS,
      controlledBotId: 'bot-qa',
      storedBotId: 'bot-design',
      selectedBot: { botId: 'bot-design' },
    })?.id,
    'bot-qa',
    '显式受控选择优先级最高',
  );
  assert.equal(
    resolveDefaultBot({
      bots: SAMPLE_BOTS,
      storedBotId: 'bot-qa',
      selectedBot: { botId: 'bot-design' },
    })?.id,
    'bot-qa',
    '本地场景记忆优先于服务端默认',
  );
  assert.equal(
    resolveDefaultBot({
      bots: SAMPLE_BOTS,
      sceneBots: { 'grp-1': { botId: 'bot-qa' } },
      selectedBot: { botId: 'bot-design' },
      groupId: 'grp-1',
    })?.id,
    'bot-qa',
    '服务端场景记忆优先于服务端全局默认',
  );
  assert.equal(
    resolveDefaultBot({
      bots: [{ ...SAMPLE_BOTS[2] }, SAMPLE_BOTS[1]],
    })?.id,
    'bot-qa',
    '无记忆时回落首个在线可用 Bot（自动跳过 offline）',
  );
  assert.equal(resolveDefaultBot({ bots: [SAMPLE_BOTS[2]] }), null, '全离线时返回 null 无感回退');
});

test('[SSR] #233 默认打开第一层统一列表、有在线 Bot 时输入框默认回显默认 Bot 头像、无 Bot 无感回退', async () => {
  const { buildSelectedBotDisplayAgent } = await loadBundledModule('src/agents/companion-inline-error.jsx', { shimReactDom: true });
  const botTarget = buildSelectedBotDisplayAgent(SAMPLE_BOTS[0], { pathname: '/demo/' });
  assert.equal(botTarget.kind, 'bot');
  assert.equal(botTarget.agentId, 'bot-design');
  assert.equal(botTarget.botId, 'bot-design');
  assert.equal(botTarget.avatarUrl, '/demo/api/bots/avatar?id=bot-design');
  assert.equal(botTarget.displayName, '设计助手');

  // resolveInitialPickerView & resolveEffectivePickerView：有在线 Bot 或会话一律先开第一层 sessions
  assert.equal(
    resolveInitialPickerView({ agents: [{ agentId: 's-1' }], launchAvailable: true, hasBots: true }),
    'sessions',
    '有在线 Bot 与会话时默认先打开第一层统一列表',
  );
  assert.equal(
    resolveInitialPickerView({ agents: [], launchAvailable: true, hasBots: true }),
    'sessions',
    '0 会话但存在在线 Bot 时默认先打开第一层统一列表',
  );
  assert.equal(
    resolveInitialPickerView({ agents: [], launchAvailable: true, hasBots: false }),
    'create',
    '0 Bot 且 0 会话且支持新建时直进 create 视图',
  );
  assert.equal(
    resolveInitialPickerView({ agents: [{ agentId: 's-1' }], launchAvailable: true, hasBots: true, pendingLaunchConfig: { agent: 'codex' } }),
    'create',
    '暂存新建会话配置时直进 create 视图',
  );
  assert.equal(
    resolveEffectivePickerView({ view: 'sessions', sessionCount: 0, botCount: 1, canCreate: true }),
    'sessions',
    '存在在线 Bot 时 view=sessions 不被强转 create',
  );
  assert.equal(
    resolveEffectivePickerView({ view: 'sessions', sessionCount: 0, botCount: 0, canCreate: true }),
    'create',
    '0 Bot 且 0 会话且可新建时自动直进 create',
  );

  const { AgentTargetIcon } = await loadBundledModule('src/agents/agent-status-pill.jsx', { shimReactDom: true });
  const withAvatarHtml = renderToStaticMarkup(React.createElement(AgentTargetIcon, { agent: botTarget, size: 16 }));
  assert.match(withAvatarHtml, /agent-target-icon--bot/);
  assert.match(withAvatarHtml, /data-agent-kind="bot"/);
  assert.match(withAvatarHtml, /data-bot-id="bot-design"/);
  assert.match(withAvatarHtml, /class="agent-target-bot-avatar"/);
  assert.match(withAvatarHtml, /src="\/demo\/api\/bots\/avatar\?id=bot-design"/);

  const noAvatarBot = buildSelectedBotDisplayAgent(SAMPLE_BOTS[1]);
  const fallbackHtml = renderToStaticMarkup(React.createElement(AgentTargetIcon, { agent: noAvatarBot, size: 16 }));
  assert.match(fallbackHtml, /agent-target-icon--bot-initial/);
  assert.match(fallbackHtml, />Q</);

  const { CompanionCapsule } = await loadBundledModule('src/agents/companion-capsule.jsx', { shimReactDom: true });
  const capsuleHtml = renderToStaticMarkup(React.createElement(CompanionCapsule, {
    text: '',
    onChangeText: () => {},
    targetAgent: botTarget,
    launchState: BASE_LAUNCH_STATE,
  }));
  assert.match(capsuleHtml, /data-testid="companion-agent-trigger"/);
  assert.match(capsuleHtml, /data-testid="companion-agent-trigger"[^>]*data-has-echo="true"/);
  assert.match(capsuleHtml, /当前 Bot：设计助手/);
  assert.match(capsuleHtml, /class="agent-target-bot-avatar"/);
  assert.match(capsuleHtml, /data-bot-id="bot-design"/);

  const capsuleUnselectedHtml = renderToStaticMarkup(React.createElement(CompanionCapsule, {
    text: '',
    onChangeText: () => {},
    targetAgent: null,
    launchState: BASE_LAUNCH_STATE,
  }));
  assert.match(capsuleUnselectedHtml, /data-testid="companion-agent-trigger"/);
  assert.doesNotMatch(capsuleUnselectedHtml, /data-has-echo=/);

  const capsuleAgentHtml = renderToStaticMarkup(React.createElement(CompanionCapsule, {
    text: '',
    onChangeText: () => {},
    targetAgent: { agentId: 's-1', name: 'Codex', brand: 'codex' },
    launchState: BASE_LAUNCH_STATE,
  }));
  assert.match(capsuleAgentHtml, /data-testid="companion-agent-trigger"[^>]*data-has-echo="true"/);

  const entryCssPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src/ui/companion-entry.css');
  const entryCss = fs.readFileSync(entryCssPath, 'utf8');
  assert.match(entryCss, /\.companion-capsule-icon-btn\[data-has-echo="true"\][\s\S]*background:\s*transparent;/);
  assert.match(entryCss, /\.companion-capsule-icon-btn\[data-has-echo="true"\]\s+\.companion-trigger-morph-slot\s*\{[\s\S]*inline-size:\s*100%;[\s\S]*block-size:\s*100%;/);
  assert.match(entryCss, /\.companion-capsule-icon-btn\[data-has-echo="true"\]\s+\.agent-target-icon\s*\{[\s\S]*inline-size:\s*100%;[\s\S]*block-size:\s*100%;/);
  const baseIconRule = entryCss.match(/\.companion-capsule-icon-btn\[data-has-echo="true"\]\s+\.agent-target-icon\s*\{([^}]*)\}/);
  assert.ok(baseIconRule, '应存在回显目标图标基础规则');
  assert.doesNotMatch(baseIconRule[1], /padding\s*:/, 'Bot 头像与首字圆标容器必须保持无内边距满铺');
  assert.match(
    entryCss,
    /\.companion-capsule-icon-btn\[data-has-echo="true"\]\s+\.agent-target-icon:not\(\.agent-target-icon--bot\):not\(\.agent-target-icon--initial\)\s*\{[\s\S]*box-sizing:\s*border-box;[\s\S]*padding:\s*5px;/,
    'Agent 品牌图标容器应设置 box-sizing: border-box 与 padding: 5px',
  );
  assert.match(entryCss, /\.companion-capsule-icon-btn\[data-has-echo="true"\]\s+\.agent-target-icon--bot:not\(\.agent-target-icon--bot-initial\)\s*\{[\s\S]*background:\s*transparent;/);
  assert.match(entryCss, /\.companion-capsule-icon-btn\[data-has-echo="true"\]\s+\.agent-target-icon\s*>\s*\.agent-brand-svg\s*\{[\s\S]*inline-size:\s*100%;[\s\S]*block-size:\s*100%;/);
  assert.doesNotMatch(entryCss, /\.astryx-/);

  // EmptyCanvasChatLanding：有在线 Bot 且未显式切去会话时自动回显默认 Bot 圆形头像；显式传 selectedBot=null（切回普通会话）时不反跳 Bot
  const { EmptyCanvasChatLanding } = await loadBundledModule('src/agents/empty-canvas-chat.jsx', { shimReactDom: true });
  const landingWithDefaultBotHtml = renderToStaticMarkup(React.createElement(EmptyCanvasChatLanding, {
    visible: true,
    sceneId: ':overview',
    agents: [{ agentId: 's-1', name: 'Codex', brand: 'codex', canWake: true }],
    targetAgent: { agentId: 's-1', name: 'Codex', brand: 'codex' },
    launchState: { ...BASE_LAUNCH_STATE, bots: SAMPLE_BOTS },
    storage: memoryStorage(),
  }));
  assert.match(landingWithDefaultBotHtml, /当前 Bot：设计助手/);
  assert.match(landingWithDefaultBotHtml, /data-bot-id="bot-design"/);

  const landingManualSessionHtml = renderToStaticMarkup(React.createElement(EmptyCanvasChatLanding, {
    visible: true,
    sceneId: ':overview',
    agents: [{ agentId: 's-1', name: 'Codex', brand: 'codex', canWake: true }],
    targetAgent: { agentId: 's-1', name: 'Codex', brand: 'codex' },
    selectedBot: null,
    launchState: { ...BASE_LAUNCH_STATE, bots: SAMPLE_BOTS },
    storage: memoryStorage(),
  }));
  assert.doesNotMatch(landingManualSessionHtml, /data-bot-id="bot-design"/, '用户手动切去普通会话（selectedBot=null）后不被自动反跳回 Bot');
  assert.match(landingManualSessionHtml, /data-agent-target-id="s-1"/);

  const landingNoBotHtml = renderToStaticMarkup(React.createElement(EmptyCanvasChatLanding, {
    visible: true,
    sceneId: ':overview',
    agents: [{ agentId: 's-1', name: 'Codex', brand: 'codex', canWake: true }],
    targetAgent: { agentId: 's-1', name: 'Codex', brand: 'codex' },
    launchState: { ...BASE_LAUNCH_STATE, bots: [] },
    storage: memoryStorage(),
  }));
  assert.doesNotMatch(landingNoBotHtml, /data-agent-kind="bot"/, '无在线 Bot 时无感回退普通会话');
  assert.match(landingNoBotHtml, /data-agent-target-id="s-1"/);
});

test('[SSR] #233 左侧 Agent 图标完整支持 grok 与 pi 品牌矢量且 fetchBots 复用缓存防重复请求闪动', async () => {
  const { resolveAgentBrand } = await loadBundledModule('src/agents/agent-target.mjs');
  assert.deepEqual(resolveAgentBrand({ agentType: 'grok' }), { brand: 'grok', label: 'Grok' });
  assert.deepEqual(resolveAgentBrand({ agentType: 'pi' }), { brand: 'pi', label: 'Pi' });
  assert.deepEqual(resolveAgentBrand({ agentType: 'github-copilot' }), { brand: 'copilot', label: 'Copilot' });
  assert.equal(resolveAgentBrand({ agentType: 'rapid-agent' }).brand, null, '不应把包含 pi 子串的无关名称误判为 Pi');

  const { AgentPickerPanel } = await loadBundledModule('src/agents/agent-picker-popover.jsx', { shimReactDom: true });
  const html = renderToStaticMarkup(React.createElement(AgentPickerPanel, {
    view: 'create',
    launchState: {
      ...BASE_LAUNCH_STATE,
      agents: [
        { id: 'codex', name: 'Codex', isDefault: true },
        { id: 'grok', name: 'Grok' },
        { id: 'pi', name: 'Pi' },
      ],
    },
    bots: SAMPLE_BOTS,
  }));
  assert.match(html, /data-provider-id="grok"[^>]*data-agent-brand="grok"/);
  assert.match(html, /data-provider-id="pi"[^>]*data-agent-brand="pi"/);
  assert.doesNotMatch(html, /agent-picker-provider-initial/, 'grok 与 pi 均应渲染矢量品牌图标而非字母兜底');

  const { createOrcaAgentCatalogAdapter } = await loadBundledModule('src/agents/agent-catalog-adapter.mjs');
  let fetchCount = 0;
  const adapter = createOrcaAgentCatalogAdapter({
    fetchImpl: async () => {
      fetchCount += 1;
      return {
        ok: true,
        json: async () => ({ ok: true, supported: true, host: 'orca', bots: SAMPLE_BOTS, selectedBot: null, sceneBots: {} }),
      };
    },
  });
  const [first, second] = await Promise.all([adapter.fetchBots(), adapter.fetchBots()]);
  const third = await adapter.fetchBots();
  assert.equal(fetchCount, 1, '重复打开面板调用 fetchBots 应复用内存缓存与并发去重，杜绝闪动');
  assert.equal(first.bots.length, 3);
  assert.equal(second.bots.length, 3);
  assert.equal(third.bots.length, 3);
});
