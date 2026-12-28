import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { TOOL_ORDER, toolRegistry } from '../src/tool-registry.mjs';
import { handleRequirementBoardTool } from '../src/tools/requirement-board.mjs';

function makeCtx(project) {
  return {
    project,
    origin: null,
    profile: null,
    miyooHomeDir: null,
    waitForPendingWrite: async () => {},
    runSerializedWrite: async fn => fn(),
  };
}

test('mcp requirement-board: 工具注册齐全并支持磁盘回退读写与局部合并', async () => {
  for (const name of ['miyoo_get_requirement_board', 'miyoo_upsert_requirement_board', 'miyoo_upsert_metrics_snapshot']) {
    assert.ok(TOOL_ORDER.includes(name), `${name} 应出现在 TOOL_ORDER`);
    assert.ok(toolRegistry.has(name), `${name} 应注册到 toolRegistry`);
  }

  const projectDir = await mkdtemp(path.join(tmpdir(), 'miyoo-mcp-req-board-'));
  await mkdir(path.join(projectDir, 'canvas'), { recursive: true });
  const ctx = makeCtx(projectDir);

  try {
    const empty = await handleRequirementBoardTool('miyoo_get_requirement_board', {}, ctx);
    assert.equal(empty.ok, true);
    assert.equal(empty.board, null);
    assert.equal(empty.metrics.snapshotCount, 0);

    const created = await handleRequirementBoardTool('miyoo_upsert_requirement_board', {
      title: '订单详情优化',
      iteration: 'v1.0',
      stage: 'review',
      overview: {
        summary: '提升信息可读性',
        background: '用户反馈字段杂乱',
        goals: ['关键金额首屏可见'],
        scopeItems: [{ id: 'detail-card', title: '金额卡片', status: 'planned' }],
      },
      tracking: [{ id: 'ev-1', event: 'order_detail_view', description: '曝光事件', status: 'ready' }],
    }, ctx);
    assert.equal(created.ok, true);
    assert.equal(created.mode, 'disk');
    assert.equal(created.board.title, '订单详情优化');

    // 默认 merge: true 保留 tracking 与 scopeItems
    const patched = await handleRequirementBoardTool('miyoo_upsert_requirement_board', {
      stage: 'dev',
      overview: { summary: '提升首屏可读性与转化' },
    }, ctx);
    assert.equal(patched.board.title, '订单详情优化');
    assert.equal(patched.board.stage, 'dev');
    assert.equal(patched.board.overview.summary, '提升首屏可读性与转化');
    assert.equal(patched.board.overview.scopeItems.length, 1);
    assert.equal(patched.board.tracking.length, 1);

    // 写入两期快照不覆盖文档与历史期次
    const s1 = await handleRequirementBoardTool('miyoo_upsert_metrics_snapshot', {
      snapshot: {
        id: 'baseline',
        label: '上线前基线',
        phase: 'baseline',
        kpis: [{ id: 'cvr', label: '下单转化', unit: '%', baselineValue: 8.1 }],
        charts: [],
      },
    }, ctx);
    assert.equal(s1.snapshotCount, 1);

    const s2 = await handleRequirementBoardTool('miyoo_upsert_metrics_snapshot', {
      snapshot: {
        id: 'd7',
        label: '上线第 7 天',
        phase: 'post-launch',
        kpis: [{ id: 'cvr', label: '下单转化', unit: '%', baselineValue: 8.1, targetValue: 9.5, currentValue: 9.8, status: 'achieved' }],
        charts: [],
      },
    }, ctx);
    assert.equal(s2.snapshotCount, 2);

    const summary = await handleRequirementBoardTool('miyoo_get_requirement_board', {}, ctx);
    assert.equal(summary.board.title, '订单详情优化');
    assert.equal(summary.metrics.snapshotCount, 2);

    const detail = await handleRequirementBoardTool('miyoo_get_requirement_board', { snapshotId: 'd7' }, ctx);
    assert.equal(detail.snapshot.id, 'd7');
    assert.equal(detail.snapshot.kpis[0].currentValue, 9.8);
  } finally {
    await rm(projectDir, { recursive: true, force: true });
  }
});
