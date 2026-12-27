import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { SCHEMA_VERSION } from '@miyoo/schema';
import { SECTION_PADDING, SECTION_TOP_INSET, STANDARD_COL_GAP } from '@miyoo/schema/layout';
import { createCanvasTools } from '../src/server.mjs';
import { TOOL_ORDER } from '../src/tool-registry.mjs';
import { readJson } from './helpers/test-utils.mjs';

async function setupWorkspace(t, prefix = 'miyoo-arrange-sec-') {
  const tmp = await mkdtemp(path.join(tmpdir(), prefix));
  const project = path.join(tmp, 'proj');
  const miyooHomeDir = path.join(tmp, 'miyoo-home');
  await mkdir(path.join(project, 'canvas'), { recursive: true });
  t.after(() => rm(tmp, { recursive: true, force: true }));
  const call = createCanvasTools({
    project,
    server: 'http://miyoo.localhost:49997',
    miyooHomeDir,
  });
  return { tmp, project, miyooHomeDir, call };
}

test('[MCP] miyoo_arrange_section：工具已注册且单 Section 重排按 100px 内边距收紧外框', async t => {
  assert.ok(TOOL_ORDER.includes('miyoo_arrange_section'));
  const { project, call } = await setupWorkspace(t);
  await writeFile(path.join(project, 'canvas/canvas.json'), JSON.stringify({
    schema: SCHEMA_VERSION,
    groups: [
      { id: 'sec-alpha', title: '核心流程', kind: 'section', nav: false },
    ],
    pages: [],
    scenes: [
      { id: 'step-one', title: '步骤一', parent: 'sec-alpha', source: { kind: 'placeholder' }, device: { w: 300, h: 400 } },
      { id: 'step-two', title: '步骤二', parent: 'sec-alpha', source: { kind: 'placeholder' }, device: { w: 300, h: 400 } },
    ],
    links: [{ id: 'l-1-2', from: 'step-one', to: 'step-two' }],
  }, null, 2));
  await writeFile(path.join(project, 'canvas/layout.json'), JSON.stringify({
    schema: SCHEMA_VERSION,
    nodes: {
      'sec-alpha': { x: 200, y: 120, w: 1400, h: 1000 },
      'step-one': { x: 760, y: 420 },
      'step-two': { x: 140, y: 310 },
    },
  }, null, 2));

  const res = await call('miyoo_arrange_section', { sectionId: 'sec-alpha' });
  assert.equal(res.ok, true);
  assert.equal(res.fitOnly, false);
  assert.equal(res.changed, true);
  assert.equal(res.totalMovedBoards, 2);
  assert.equal(res.sections.length, 1);
  assert.equal(res.sections[0].sectionId, 'sec-alpha');
  assert.equal(res.sections[0].resized, true);

  const layout = await readJson(path.join(project, 'canvas/layout.json'));
  assert.deepEqual(layout.nodes['step-one'], { x: SECTION_PADDING, y: SECTION_TOP_INSET });
  assert.deepEqual(layout.nodes['step-two'], { x: SECTION_PADDING + 300 + STANDARD_COL_GAP, y: SECTION_TOP_INSET });
  assert.deepEqual(layout.nodes['sec-alpha'], {
    x: 200,
    y: 120,
    w: 100 + 300 + STANDARD_COL_GAP + 300 + 100,
    h: 100 + 400 + 100,
  });
});

test('[MCP] miyoo_arrange_section：多 Section 批量重排触发兄弟 Section 避让且不破坏未指定 Section 内部排布', async t => {
  const { project, call } = await setupWorkspace(t, 'miyoo-arrange-multi-');
  await writeFile(path.join(project, 'canvas/canvas.json'), JSON.stringify({
    schema: SCHEMA_VERSION,
    groups: [
      { id: 'sec-first', title: '分组一', kind: 'section', nav: false },
      { id: 'sec-second', title: '分组二', kind: 'section', nav: false },
      { id: 'sec-keep', title: '未指定分组', kind: 'section', nav: false },
    ],
    pages: [],
    scenes: [
      { id: 'f1', title: 'F1', parent: 'sec-first', source: { kind: 'placeholder' }, device: { w: 400, h: 500 } },
      { id: 'f2', title: 'F2', parent: 'sec-first', source: { kind: 'placeholder' }, device: { w: 400, h: 500 } },
      { id: 's1', title: 'S1', parent: 'sec-second', source: { kind: 'placeholder' }, device: { w: 300, h: 400 } },
      { id: 'k1', title: 'K1', parent: 'sec-keep', source: { kind: 'placeholder' }, device: { w: 300, h: 400 } },
      { id: 'k2', title: 'K2', parent: 'sec-keep', source: { kind: 'placeholder' }, device: { w: 300, h: 400 } },
    ],
    links: [{ id: 'l-f1-f2', from: 'f1', to: 'f2' }],
  }, null, 2));
  await writeFile(path.join(project, 'canvas/layout.json'), JSON.stringify({
    schema: SCHEMA_VERSION,
    nodes: {
      // sec-first 初始宽度 600px，重排后两块 400px 画板横向排开需要 100+400+160+400+100 = 1160px，必定撞到右侧 sec-keep (x=700)
      'sec-first': { x: 0, y: 0, w: 600, h: 1200 },
      f1: { x: 100, y: 100 },
      f2: { x: 100, y: 660 },
      'sec-second': { x: 0, y: 1500, w: 800, h: 900 },
      s1: { x: 300, y: 300 },
      'sec-keep': { x: 700, y: 0, w: 900, h: 700 },
      k1: { x: 130, y: 140 },
      k2: { x: 480, y: 210 },
    },
  }, null, 2));

  const res = await call('miyoo_arrange_section', { sectionIds: ['sec-first', 'sec-second'] });
  assert.equal(res.ok, true);
  assert.equal(res.sections.length, 2);
  assert.ok(Array.isArray(res.avoidedSections) && res.avoidedSections.some(s => s.sectionId === 'sec-keep'));

  const layout = await readJson(path.join(project, 'canvas/layout.json'));
  // sec-keep 被向右推开以避免与扩张后的 sec-first 重叠
  assert.ok(layout.nodes['sec-keep'].x >= layout.nodes['sec-first'].x + layout.nodes['sec-first'].w);
  // 未指定 sec-keep 内部画板相对坐标原封不动
  assert.deepEqual(layout.nodes.k1, { x: 130, y: 140 });
  assert.deepEqual(layout.nodes.k2, { x: 480, y: 210 });
});

test('[MCP] miyoo_arrange_section(fitOnly=true)：仅按 100px 收紧外框不移动内部画板世界位置', async t => {
  const { project, call } = await setupWorkspace(t, 'miyoo-arrange-fit-');
  await writeFile(path.join(project, 'canvas/canvas.json'), JSON.stringify({
    schema: SCHEMA_VERSION,
    groups: [
      { id: 'sec-fit', title: '仅收紧', kind: 'section', nav: false },
    ],
    pages: [],
    scenes: [
      { id: 'b1', title: 'B1', parent: 'sec-fit', source: { kind: 'placeholder' }, device: { w: 300, h: 400 } },
      { id: 'b2', title: 'B2', parent: 'sec-fit', source: { kind: 'placeholder' }, device: { w: 300, h: 400 } },
    ],
    links: [],
  }, null, 2));
  await writeFile(path.join(project, 'canvas/layout.json'), JSON.stringify({
    schema: SCHEMA_VERSION,
    nodes: {
      'sec-fit': { x: 100, y: 100, w: 1500, h: 1200 },
      b1: { x: 260, y: 240 },
      b2: { x: 700, y: 310 },
    },
  }, null, 2));

  const res = await call('miyoo_arrange_section', { sectionId: 'sec-fit', fitOnly: true });
  assert.equal(res.ok, true);
  assert.equal(res.fitOnly, true);
  assert.equal(res.totalMovedBoards, 0);

  const layout = await readJson(path.join(project, 'canvas/layout.json'));
  // 世界坐标严格不变：b1 原世界 (360, 340)，b2 原世界 (800, 410)
  assert.equal(layout.nodes['sec-fit'].x + layout.nodes.b1.x, 360);
  assert.equal(layout.nodes['sec-fit'].y + layout.nodes.b1.y, 340);
  assert.equal(layout.nodes['sec-fit'].x + layout.nodes.b2.x, 800);
  assert.equal(layout.nodes['sec-fit'].y + layout.nodes.b2.y, 410);
  // 相对偏移严格不变
  assert.equal(layout.nodes.b2.x - layout.nodes.b1.x, 440);
  assert.equal(layout.nodes.b2.y - layout.nodes.b1.y, 70);
  // 四周内边距严格为 100px
  assert.equal(layout.nodes['sec-fit'].w, (800 + 300 - 360) + 200);
  assert.equal(layout.nodes['sec-fit'].h, (410 + 400 - 340) + 200);
});

test('[MCP] miyoo_arrange_section：异常输入清晰报错且不退化 miyoo_upsert_board 坐标保护', async t => {
  const { project, call } = await setupWorkspace(t, 'miyoo-arrange-err-');
  await writeFile(path.join(project, 'canvas/canvas.json'), JSON.stringify({
    schema: SCHEMA_VERSION,
    groups: [
      { id: 'scene-nav', title: '顶层场景', kind: 'flow' },
      { id: 'sec-empty', title: '空分组', kind: 'section', nav: false },
      { id: 'sec-valid', title: '有效分组', kind: 'section', nav: false },
    ],
    pages: [],
    scenes: [
      { id: 'board-one', title: '画板一', parent: 'sec-valid', source: { kind: 'placeholder' }, device: 'phone' },
    ],
    links: [],
  }, null, 2));
  await writeFile(path.join(project, 'canvas/layout.json'), JSON.stringify({
    schema: SCHEMA_VERSION,
    nodes: {
      'sec-valid': { x: 0, y: 0, w: 600, h: 1000 },
      'board-one': { x: 140, y: 180 },
    },
  }, null, 2));

  await assert.rejects(() => call('miyoo_arrange_section', {}), /sectionId/);
  await assert.rejects(() => call('miyoo_arrange_section', { sectionId: 'not-exist' }), /找不到分组 Section/);
  await assert.rejects(() => call('miyoo_arrange_section', { sectionId: 'sec-empty' }), /为空/);
  await assert.rejects(() => call('miyoo_arrange_section', { sectionId: 'scene-nav' }), /不是分组 Section/);
  await assert.rejects(() => call('miyoo_arrange_section', { sectionId: 'board-one' }), /不是分组 Section/);

  // 回归：miyoo_upsert_board 更新同父容器已有画板仍忽略 x/y 并返回 POSITION_IGNORED
  const upsertRes = await call('miyoo_upsert_board', {
    boardId: 'board-one',
    title: '新标题',
    x: 999,
    y: 888,
  });
  assert.ok(upsertRes.warnings?.some(w => w.code === 'POSITION_IGNORED'));
  const layoutAfter = await readJson(path.join(project, 'canvas/layout.json'));
  assert.deepEqual(layoutAfter.nodes['board-one'], { x: 140, y: 180 });
});
