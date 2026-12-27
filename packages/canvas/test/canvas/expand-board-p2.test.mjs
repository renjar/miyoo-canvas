import assert from 'node:assert/strict';
import test from 'node:test';
import { loadBundledModule } from '../helpers/esbuild-test-helper.mjs';
import { runExpandSelectedElement } from '../../src/flow/expand-board-model.mjs';
import {
  EXPAND_INTENT_KINDS,
  PLACEHOLDER_BOARD_REASON,
  buildBranchesExpandPrompt,
  createExpandBoardIntent,
  createExpandIntentAnchor,
  executePlaceholderExpandSubmit,
  submitExpandBoardIntent,
} from '../../src/flow/expand-board-intent.mjs';

test('[业务] expand-board 二期：无跳转元素先开意图不落盘，发送时落盘占位画板+锚点连线+结构化指令且失败不发脏指令', async () => {
  const sourceBoard = {
    id: 'board-home',
    title: '首页',
    parent: 'g-flow',
    x: 0,
    y: 0,
    w: 390,
    h: 844,
    radius: 44,
    theme: 'dark',
    source: { kind: 'url', service: 'web', path: '/home' },
  };
  const patches = [];
  const focused = [];
  const modes = [];
  const openedIntents = [];

  const makeState = () => ({
    data: {
      canvas: { groups: [{ id: 'g-flow' }], scenes: [{ id: 'board-home', title: '首页', parent: 'g-flow', source: { kind: 'url', service: 'web', path: '/home' }, device: 'iphone-16-pro', radius: 44, theme: 'dark' }], links: [] },
      layout: { nodes: { 'board-home': { x: 0, y: 0 } } },
      runtime: { services: [] },
      etags: { canvas: 'e1', layout: 'l1' },
    },
    model: {
      groupOf: () => 'g-flow',
      scene: () => ({ boards: [sourceBoard], edges: [] }),
      boards: new Map([['board-home', sourceBoard]]),
    },
    scene: { boards: [sourceBoard], edges: [] },
    styles: {
      frame: {
        state: { viewport: { w: 390, h: 844 } },
        request: async () => ({ status: 'none' }),
      },
      element: { selector: '#submit-btn', tag: 'button', text: '提交订单', expandable: true, rect: { x: 20, y: 700, w: 350, h: 48 } },
      selectedPage: { sceneId: 'board-home', route: '/home' },
    },
    patchDocument: async (doc, body) => {
      patches.push({ doc, body });
      return { ok: true, data: { scenes: [], links: [] }, etag: 'next' };
    },
    locateBoard: () => {},
    changeMode: m => modes.push(m),
    showTransientStatus: () => {},
  });

  // 1. 探测返回 none 时不提前落盘，回调触发打开意图
  const state = makeState();
  const opened = await runExpandSelectedElement({
    getLatest: () => state,
    probeCommand: 'probeElementNavigation',
    toLocalPosition: (_m, _b, pt) => pt,
    formatWriteError: () => '写入失败',
    onNoNavigation: info => openedIntents.push(info),
  });
  assert.equal(opened, true);
  assert.equal(patches.length, 0, '发送前严禁落盘占位画板');
  assert.equal(openedIntents.length, 1);

  // 2. 构造占位展开意图与锚点
  const intent = createExpandBoardIntent({
    kind: EXPAND_INTENT_KINDS.PLACEHOLDER,
    sourceBoard: openedIntents[0].sourceBoard,
    sourceRoute: openedIntents[0].sourceRoute,
    element: openedIntents[0].element,
    viewport: openedIntents[0].viewport,
  });
  assert.equal(intent.label, '从「首页」的「提交订单」展开新画板');
  assert.equal(intent.allowEmptySubmit, false);
  const anchor = createExpandIntentAnchor({ intent, sceneId: 'g-flow' });
  assert.equal(anchor.expandIntentId, intent.id);
  assert.equal(anchor.selector, '#submit-btn');

  // 3. 发送前取消：零写入残留
  assert.equal(patches.length, 0);

  // 4. addScene 失败时不发脏指令
  const sentPrompts = [];
  const failingState = { ...state, patchDocument: async () => ({ ok: false, status: 500 }) };
  const failRes = await submitExpandBoardIntent({
    intent,
    args: { text: '订单确认页', onError: () => {} },
    expandBoard: {
      submitExpandIntent: ({ intent: it, userPrompt }) => executePlaceholderExpandSubmit({
        intent: it, userPrompt, getLatest: () => failingState, onPendingFocus: id => focused.push(id),
        toLocalPosition: (_m, _b, pt) => pt, formatWriteError: () => '落盘失败',
      }),
      clearIntent: () => {},
    },
    submitRegular: async payload => { sentPrompts.push(payload.text); return true; },
  });
  assert.equal(failRes.ok, false);
  assert.equal(sentPrompts.length, 0, 'addScene 失败时不得发送指令给 Agent');

  // 5. 成功落盘占位画板+锚点连线并发送结构化指令；若 Agent 派发失败后重试，复用已建画板 ID 不重复建板
  const createdRef = { current: null };
  let clearedCount = 0;
  let agentAttempts = 0;
  const mockExpandBoard = {
    submitExpandIntent: ({ intent: it, userPrompt }) => executePlaceholderExpandSubmit({
      intent: it, userPrompt, getLatest: () => state, onPendingFocus: id => focused.push(id),
      toLocalPosition: (_m, _b, pt) => pt, formatWriteError: () => 'err', createdRef,
    }),
    clearIntent: () => { clearedCount += 1; },
  };
  const firstTry = await submitExpandBoardIntent({
    intent,
    args: { text: '订单确认页，含收货地址与支付方式', onError: () => {} },
    expandBoard: mockExpandBoard,
    submitRegular: async payload => {
      agentAttempts += 1;
      sentPrompts.push(payload.text);
      return agentAttempts === 1 ? { ok: false, message: 'Agent 离线' } : true;
    },
  });
  assert.equal(firstTry.ok, false);
  assert.equal(clearedCount, 0);
  const addScenePatch = patches.find(p => p.doc === 'canvas' && p.body.op === 'addScene');
  assert.ok(addScenePatch);
  assert.deepEqual(addScenePatch.body.scene.source, { kind: 'placeholder', reason: PLACEHOLDER_BOARD_REASON });
  assert.equal(addScenePatch.body.scene['x-agent-status'], 'building');
  assert.equal(addScenePatch.body.scene.device, 'iphone-16-pro');
  assert.equal(addScenePatch.body.scene.radius, 44);
  assert.equal(addScenePatch.body.scene.theme, 'dark');
  assert.equal(addScenePatch.body.scene.parent, 'g-flow');
  assert.equal(addScenePatch.body.link.label, '提交订单');
  assert.equal(addScenePatch.body.link.anchor?.selector, '#submit-btn');
  assert.equal(addScenePatch.body.link.anchor?.route, '/home');
  assert.ok(modes.includes('preview'));
  assert.deepEqual(focused, [addScenePatch.body.scene.id]);
  assert.match(sentPrompts[0], new RegExp(addScenePatch.body.scene.id));
  assert.match(sentPrompts[0], new RegExp(addScenePatch.body.link.id));
  assert.match(sentPrompts[0], /miyoo_upsert_board/);
  assert.match(sentPrompts[0], /x-agent-status.*"ready"/);

  // 重试不再重复调用 addScene
  const retryRes = await submitExpandBoardIntent({
    intent,
    args: { text: '订单确认页，含收货地址与支付方式' },
    expandBoard: mockExpandBoard,
    submitRegular: async payload => { sentPrompts.push(payload.text); return true; },
  });
  assert.equal(retryRes, true);
  assert.equal(clearedCount, 1);
  assert.equal(patches.filter(p => p.doc === 'canvas' && p.body.op === 'addScene').length, 1);

  // 6. 条件分支上下文拼装（允许空输入直发）
  const branchesIntent = createExpandBoardIntent({
    kind: EXPAND_INTENT_KINDS.BRANCHES,
    sourceBoard,
    sourceRoute: '/home',
    element: { selector: '#checkout', text: '立即结算' },
  });
  assert.equal(branchesIntent.label, '从「首页」的「立即结算」展开全部条件分支');
  assert.equal(branchesIntent.allowEmptySubmit, true);
  const branchesPrompt = buildBranchesExpandPrompt({
    sourceBoardId: 'board-home',
    sourceBoardTitle: '首页',
    sourceRoute: '/home',
    element: { selector: '#checkout', text: '立即结算' },
    existingBoards: [
      sourceBoard,
      { id: 'board-login', title: '登录页', source: { kind: 'url', service: 'web', path: '/login' } },
      { id: 'board-next', title: '待生成', source: { kind: 'placeholder', reason: 'AI 生成中' } },
    ],
    userPrompt: '',
  });
  assert.match(branchesPrompt, /board-home/);
  assert.match(branchesPrompt, /#checkout/);
  assert.match(branchesPrompt, /board-login/);
  assert.match(branchesPrompt, /\/login/);
  assert.match(branchesPrompt, /miyoo_upsert_board/);
  assert.match(branchesPrompt, /miyoo_upsert_link/);
  assert.match(branchesPrompt, /if\/else/);
});

test('[业务] board-context 右键菜单紧邻展开为新画板下方展示「展开全部条件分支」', async () => {
  const { buildBoardContextItems } = await loadBundledModule('src/board/board-context.jsx', { shimReactDom: true });
  const calls = [];
  const items = buildBoardContextItems({
    menu: {
      boardId: 'board-home',
      x: 100,
      y: 120,
      expandableElement: { selector: '#pay-btn', tag: 'button', text: '去支付', expandable: true },
    },
    frame: { ready: true, request: async () => ({}), state: { route: '/checkout' } },
    stack: null,
    openUrl: 'http://127.0.0.1:4100/checkout',
    guides: { state: { lines: [], visible: true }, toggle: () => {}, clear: () => {}, remove: () => {} },
    canvasBg: 'default',
    refreshingScene: false,
    onRefreshScene: () => {},
    onFocusBoard: () => {},
    onExpandElement: arg => calls.push(['single', arg]),
    onExpandBranches: arg => calls.push(['branches', arg]),
    expandingElement: false,
    sources: new Map([['board-home', { path: '/checkout' }]]),
    navigate: () => {},
    reloadAll: () => {},
    addGuide: () => {},
    setCanvasBg: () => {},
  });
  assert.equal(items[0]?.id, 'expand-board-element');
  assert.equal(items[1]?.id, 'expand-board-branches');
  assert.equal(items[1]?.label, '展开全部条件分支');
  assert.equal(items[1]?.icon?.props?.name, 'GitBranch');
  assert.equal(items[2]?.type, 'divider');
  items[1].onClick();
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], 'branches');
  assert.equal(calls[0][1].element.selector, '#pay-btn');
  assert.deepEqual(calls[0][1].selectedPage, { sceneId: 'board-home', route: '/checkout' });
});
