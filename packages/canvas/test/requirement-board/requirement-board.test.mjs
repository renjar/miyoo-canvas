import assert from 'node:assert/strict';
import { test } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadBundledModule } from '../helpers/esbuild-test-helper.mjs';
import {
  buildBoardSavePayload,
  draftFromBoard,
  groupTrackingByStatus,
  hasRequirementBoardContent,
  readRequirementBoardHidden,
  resolveActiveBoardTab,
  resolveRequirementBoardTabs,
  safeReferenceUrl,
  shouldShowRequirementBoardEntry,
  writeRequirementBoardHidden,
} from '../../src/requirement-board/requirement-board-model.mjs';

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: key => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: key => map.delete(key),
  };
}

test('requirement-board model: 左栏默认展示、按项目隐藏/恢复与公网按需显隐', () => {
  const storage = createMemoryStorage();
  assert.equal(readRequirementBoardHidden(storage, 'alpha'), false);
  assert.equal(shouldShowRequirementBoardEntry({ isPublicReview: false, hidden: false, hasContent: false }), true);

  writeRequirementBoardHidden(storage, 'alpha', true);
  assert.equal(readRequirementBoardHidden(storage, 'alpha'), true);
  assert.equal(readRequirementBoardHidden(storage, 'beta'), false);
  assert.equal(shouldShowRequirementBoardEntry({ isPublicReview: false, hidden: true, hasContent: true }), false);

  writeRequirementBoardHidden(storage, 'alpha', false);
  assert.equal(shouldShowRequirementBoardEntry({ isPublicReview: false, hidden: false, hasContent: true }), true);

  // 公网评审仅在有内容时展示
  assert.equal(shouldShowRequirementBoardEntry({ isPublicReview: true, hidden: false, hasContent: false }), false);
  assert.equal(shouldShowRequirementBoardEntry({ isPublicReview: true, hidden: false, hasContent: true }), true);
});

test('requirement-board model: 模块快捷切换动态显现、URL 安全校验与轻量编辑载荷保留其他字段', () => {
  assert.equal(hasRequirementBoardContent(null, { snapshots: [] }), false);
  assert.deepEqual(resolveRequirementBoardTabs({ title: 'T' }, { snapshots: [] }).map(t => t.id), ['overview']);
  assert.deepEqual(
    resolveRequirementBoardTabs(
      { title: 'T', tracking: [{ id: 't1', event: 'ev', status: 'ready' }] },
      { snapshots: [{ id: 's1', label: 'D7', phase: 'post-launch', kpis: [], charts: [] }] },
    ).map(t => t.id),
    ['overview', 'metrics', 'tracking'],
  );
  assert.equal(resolveActiveBoardTab('metrics', [{ id: 'overview' }]), 'overview');
  assert.equal(safeReferenceUrl('javascript:alert(1)'), null);
  assert.equal(safeReferenceUrl('https://example.com/prd'), 'https://example.com/prd');

  const grouped = groupTrackingByStatus([
    { id: '1', event: 'a', status: 'pending' },
    { id: '2', event: 'b', status: 'ready' },
    { id: '3', event: 'c', status: 'legacy' },
  ]);
  assert.deepEqual(grouped.map(g => g.status), ['ready', 'pending', 'legacy']);

  const existing = {
    title: '原需求',
    stage: 'review',
    overview: { summary: '旧摘要', background: '背景', goals: ['G1'], scopeItems: [{ id: 's1', title: 'S1', detail: '明细', linkedBoardId: 'b1' }] },
    tracking: [{ id: 't1', event: 'e1', description: 'd1' }],
    references: [{ id: 'r1', title: 'PRD', url: 'https://example.com/prd' }],
  };
  const draft = draftFromBoard(existing);
  draft.summary = '新摘要';
  const saved = buildBoardSavePayload(draft, existing);
  assert.equal(saved.overview.summary, '新摘要');
  assert.deepEqual(saved.overview.goals, ['G1']);
  assert.equal(saved.overview.scopeItems[0].detail, '明细');
  assert.equal(saved.overview.scopeItems[0].linkedBoardId, 'b1');
  assert.equal(saved.tracking.length, 1);
  assert.equal(saved.references.length, 1);
});

test('requirement-board ui: 4 类 SVG 图表渲染、空态容错与明细表切换按钮', async () => {
  const { DataChart } = await loadBundledModule('src/ui/data-charts.jsx');

  const barHtml = renderToStaticMarkup(React.createElement(DataChart, {
    chart: {
      id: 'c-bar',
      title: '上线前后对比',
      kind: 'comparison-bar',
      categories: ['转化率', '留存率'],
      series: [
        { name: '上线前', tone: 'baseline', values: [12, 34] },
        { name: '上线后', tone: 'current', values: [18, 41] },
      ],
    },
  }));
  assert.ok(barHtml.includes('data-chart-kind="comparison-bar"'));
  assert.ok(barHtml.includes('查看明细'));
  assert.ok(barHtml.includes('上线前'));
  assert.ok(barHtml.includes('上线后'));

  const lineHtml = renderToStaticMarkup(React.createElement(DataChart, {
    chart: {
      id: 'c-line',
      title: '核心趋势',
      kind: 'trend-line',
      launchMarker: 'D0',
      categories: ['D-2', 'D-1', 'D0', 'D+1', 'D+2'],
      series: [{ name: '日活', tone: 'current', values: [100, 110, 130, 160, 175] }],
    },
  }));
  assert.ok(lineHtml.includes('data-chart-kind="trend-line"'));
  assert.ok(lineHtml.includes('data-testid="chart-launch-marker"'));
  assert.ok(lineHtml.includes('D0'));

  const distHtml = renderToStaticMarkup(React.createElement(DataChart, {
    chart: {
      id: 'c-dist',
      title: '渠道占比',
      kind: 'distribution-bar',
      items: [
        { label: '自然流量', value: 620, share: 62, baselineValue: 500 },
        { label: '分享回流', value: 380, share: 38 },
      ],
    },
  }));
  assert.ok(distHtml.includes('data-chart-kind="distribution-bar"'));
  assert.ok(distHtml.includes('自然流量'));

  const funnelHtml = renderToStaticMarkup(React.createElement(DataChart, {
    chart: {
      id: 'c-funnel',
      title: '转化漏斗',
      kind: 'funnel',
      items: [
        { label: '浏览', value: 1000, share: 100 },
        { label: '点击', value: 420, share: 42 },
        { label: '下单', value: 150, share: 15 },
      ],
    },
  }));
  assert.ok(funnelHtml.includes('data-chart-kind="funnel"'));
  assert.ok(funnelHtml.includes('<polygon'));

  const emptyChartHtml = renderToStaticMarkup(React.createElement(DataChart, {
    chart: { id: 'c-empty', title: '空图表', kind: 'trend-line', categories: [], series: [] },
  }));
  assert.ok(emptyChartHtml.includes('暂无图表数据'));
});

test('requirement-board ui: 概览、数据看板、埋点与空态/有数状态渲染', async () => {
  const { RequirementBoardOverview } = await loadBundledModule('src/requirement-board/requirement-board-overview.jsx');
  const { RequirementBoardMetrics } = await loadBundledModule('src/requirement-board/requirement-board-metrics.jsx');
  const { RequirementBoardTracking } = await loadBundledModule('src/requirement-board/requirement-board-tracking.jsx');
  const { RequirementBoardPane } = await loadBundledModule('src/requirement-board/requirement-board-pane.jsx');
  const { createRequirementBoardPaneDefinition, createRequirementBoardSlotEntry } = await loadBundledModule('src/requirement-board/register-requirement-board.jsx');

  const board = {
    schemaVersion: 1,
    updatedAt: '2026-12-27T08:00:00.000Z',
    title: '首页体验升级',
    iteration: 'v1.5',
    stage: 'launched',
    overview: {
      summary: '一句话核心目标说明',
      background: '旧版路径长、跳出率高',
      goals: ['首屏加载 < 1s', '核心转化 +20%'],
      scopeItems: [
        {
          id: 'home-card',
          title: '卡片重构',
          summary: '精简字段',
          detail: '展开后的详细说明内容',
          status: 'done',
          linkedSceneId: 'home',
          linkedBoardId: 'home-main',
        },
      ],
      notes: '暂不改动后台配置',
    },
    tracking: [
      { id: 't1', event: 'card_click', description: '卡片点击', status: 'ready', detail: '参数含 card_id' },
      { id: 't2', event: 'card_share', description: '卡片分享', status: 'pending' },
    ],
    references: [
      { id: 'r1', title: '需求文档', url: 'https://example.com/prd', kind: 'prd' },
      { id: 'r2', title: '非法链接', url: 'javascript:alert(1)', kind: 'other' },
    ],
  };

  const overviewHtml = renderToStaticMarkup(React.createElement(RequirementBoardOverview, {
    board,
    onLocateBoard: () => {},
  }));
  assert.ok(overviewHtml.includes('一句话核心目标说明'));
  assert.ok(overviewHtml.includes('定位画板'));
  // 默认先核心后明细：detail 默认收起
  assert.equal(overviewHtml.includes('展开后的详细说明内容'), false);
  assert.ok(overviewHtml.includes('data-testid="req-scope-expand-home-card"'));
  assert.equal(overviewHtml.includes('暂不改动后台配置'), false);

  const metricsHtml = renderToStaticMarkup(React.createElement(RequirementBoardMetrics, {
    metrics: {
      schemaVersion: 1,
      updatedAt: '2026-12-27T09:00:00.000Z',
      snapshots: [
        {
          id: 'base',
          label: '上线前基线',
          phase: 'baseline',
          capturedAt: '2026-12-20T09:00:00.000Z',
          kpis: [{ id: 'cvr', label: '转化率', unit: '%', baselineValue: 10, targetValue: 12, currentValue: 10, status: 'baseline' }],
          charts: [],
        },
        {
          id: 'd7',
          label: '上线第 7 天',
          phase: 'post-launch',
          capturedAt: '2026-12-27T09:00:00.000Z',
          windowLabel: '近 7 天',
          kpis: [{ id: 'cvr', label: '转化率', unit: '%', baselineValue: 10, targetValue: 12, currentValue: 12.6, deltaLabel: '+26%', status: 'achieved', detail: '排除灰度异常流量' }],
          charts: [{ id: 'c1', title: '转化趋势', kind: 'trend-line', launchMarker: '上线日', categories: ['D-1', '上线日', 'D+1'], series: [{ name: '转化', tone: 'current', values: [10, 11, 12.6] }] }],
        },
      ],
    },
  }));
  assert.ok(metricsHtml.includes('转化率'));
  assert.ok(metricsHtml.includes('12.6%'));
  assert.ok(metricsHtml.includes('+26%'));
  assert.ok(metricsHtml.includes('基线 10%'));
  assert.ok(metricsHtml.includes('目标 12%'));
  assert.equal(metricsHtml.includes('排除灰度异常流量'), false);
  assert.ok(metricsHtml.includes('data-testid="req-snapshot-switcher"'));

  const trackingHtml = renderToStaticMarkup(React.createElement(RequirementBoardTracking, {
    board,
    canUseDocsBrowser: true,
    onOpenReference: () => {},
  }));
  assert.ok(trackingHtml.includes('card_click'));
  assert.ok(trackingHtml.includes('需求文档'));
  assert.equal(trackingHtml.includes('javascript:alert(1)'), false);

  const emptyPaneHtml = renderToStaticMarkup(React.createElement(RequirementBoardPane, {
    board: null,
    metrics: { schemaVersion: 1, updatedAt: null, snapshots: [] },
    loading: false,
    isPublicReview: false,
    canCollaborateAgent: true,
    onManualCreate: () => {},
  }));
  assert.ok(emptyPaneHtml.includes('data-testid="req-board-empty"'));
  assert.ok(emptyPaneHtml.includes('从项目需求文档生成需求概览'));
  assert.ok(emptyPaneHtml.includes('拉取迭代基线与数据对比'));
  assert.ok(emptyPaneHtml.includes('手动新建概览'));

  const def = createRequirementBoardPaneDefinition({ renderPane: () => null });
  assert.equal(def.kind, 'requirement-board');
  assert.equal(def.singleton, true);
  assert.equal(def.defaultWidth, 680);
  assert.equal(def.minWidth, 420);
  assert.equal(def.maxWidth, 1120);

  assert.equal(createRequirementBoardSlotEntry({ isPublicReview: true, hasContent: false, onOpen: () => {} }), null);
  assert.ok(createRequirementBoardSlotEntry({ isPublicReview: true, hasContent: true, onOpen: () => {} }));
  assert.equal(createRequirementBoardSlotEntry({ isPublicReview: false, hidden: true, hasContent: true, onOpen: () => {} }), null);
  assert.ok(createRequirementBoardSlotEntry({ isPublicReview: false, hidden: false, hasContent: false, onOpen: () => {} }));
});
