import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { SCHEMA_VERSION } from '@miyoo/schema';
import { createCanvasTools } from '../src/server.mjs';
import { toolRegistry, tools } from '../src/tool-registry.mjs';
import { checkArguments, SERVICE_ID_RE2_PATTERN } from '../src/tools/common.mjs';

function findRe2IncompatibleSyntax(pattern) {
  const issues = [];
  let inCharClass = false;
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i];
    if (ch === '\\') {
      const next = pattern[i + 1];
      if (!inCharClass && next >= '1' && next <= '9') {
        issues.push(`反向引用 \\${next}`);
      }
      if (next === 'u') {
        issues.push('ECMAScript \\u 转义（RE2 不支持）');
      }
      i++;
      continue;
    }
    if (ch === '[' && !inCharClass) {
      inCharClass = true;
      continue;
    }
    if (ch === ']' && inCharClass) {
      inCharClass = false;
      continue;
    }
    if (!inCharClass && ch === '(' && pattern[i + 1] === '?') {
      const rest = pattern.slice(i, i + 4);
      if (rest.startsWith('(?=') || rest.startsWith('(?!') || rest.startsWith('(?<=') || rest.startsWith('(?<!')) {
        issues.push(`不支持的环视语法 ${rest.slice(0, rest[2] === '<' ? 4 : 3)}`);
      }
    }
  }
  return issues;
}

function walkSchema(node, pointer, visitor) {
  if (!node || typeof node !== 'object') return;
  visitor(node, pointer);
  if (Array.isArray(node)) {
    node.forEach((item, index) => walkSchema(item, `${pointer}/${index}`, visitor));
    return;
  }
  for (const [key, value] of Object.entries(node)) {
    walkSchema(value, `${pointer}/${key}`, visitor);
  }
}

test('[MCP] tool-registry：全量 MCP tool inputSchema 兼容 RE2 → 不含环视、反向引用与 not', () => {
  const serializedTools = JSON.parse(JSON.stringify(tools));
  assert.ok(serializedTools.length > 0);
  const violations = [];
  let patternCount = 0;

  for (const spec of serializedTools) {
    walkSchema(spec.inputSchema, `${spec.name}#`, (node, pointer) => {
      if (Object.hasOwn(node, 'not')) {
        violations.push(`${pointer}: MCP tool inputSchema 不得包含 not 关键字`);
      }
      if (typeof node.pattern === 'string') {
        patternCount++;
        assert.doesNotThrow(() => new RegExp(node.pattern), `${pointer} 正则无法编译`);
        for (const reason of findRe2IncompatibleSyntax(node.pattern)) {
          violations.push(`${pointer}/pattern (${node.pattern}): ${reason}`);
        }
      }
    });
  }

  assert.ok(patternCount > 0, '应至少检查到 1 条 pattern');
  assert.deepEqual(violations, []);

  const upsertBoard = serializedTools.find(item => item.name === 'miyoo_upsert_board');
  assert.equal(upsertBoard?.inputSchema?.properties?.preview?.anyOf?.[0]?.pattern, SERVICE_ID_RE2_PATTERN);
});

test('[MCP] checkArguments：全量 serviceId/previewId 入口传入 xn- 前缀 → 运行时均拒绝', () => {
  const rejectedCases = [
    ['miyoo_upsert_board', { boardId: 'home', preview: 'xn-bad' }],
    ['miyoo_register_preview', { serviceId: 'xn-bad', origin: 'http://127.0.0.1:5174' }],
    ['miyoo_register_preview', { serviceId: 'web', origin: 'http://127.0.0.1:5174', previewId: 'xn-bad' }],
    ['miyoo_unregister_preview', { previewId: 'xn-bad' }],
    ['miyoo_configure_service', { serviceId: 'xn-bad', origin: 'http://127.0.0.1:5174' }],
    ['miyoo_init_project', { serviceId: 'xn-bad', serviceOrigin: 'http://127.0.0.1:5173', startServer: false }],
    ['miyoo_init_project', { services: [{ id: 'xn-bad', origin: 'http://127.0.0.1:5173' }], startServer: false }],
    ['miyoo_record_mock', { serviceId: 'xn-bad', mockId: 'mock-one', method: 'GET', path: '/api/demo' }],
    ['miyoo_get_changes', { projectId: 'xn-bad' }],
    ['miyoo_ack_changes', { projectId: 'xn-bad' }],
    ['miyoo_report_changes', { projectId: 'xn-bad', results: [{ id: 'item-1', revision: 1 }] }],
  ];

  for (const [toolName, args] of rejectedCases) {
    const entry = toolRegistry.get(toolName);
    assert.ok(entry, `缺少工具：${toolName}`);
    assert.throws(
      () => checkArguments(entry.spec.inputSchema, args),
      /xn-/,
      `${toolName} 应拒绝 xn- 前缀参数`,
    );
  }

  const validCases = [
    ['miyoo_upsert_board', { boardId: 'home', preview: 'pr-12' }],
    ['miyoo_upsert_board', { boardId: 'home', preview: null }],
    ['miyoo_register_preview', { serviceId: 'shop-web', origin: 'http://127.0.0.1:5174', previewId: 'pr-12' }],
    ['miyoo_unregister_preview', { previewId: 'pr-12' }],
    ['miyoo_configure_service', { serviceId: 'shop-web', origin: 'http://127.0.0.1:5174' }],
    ['miyoo_init_project', { serviceId: 'shop-web', serviceOrigin: 'http://127.0.0.1:5173', startServer: false }],
    ['miyoo_record_mock', { serviceId: 'shop-web', mockId: 'mock-one', method: 'GET', path: '/api/demo' }],
    ['miyoo_get_changes', { projectId: 'shop-web' }],
  ];

  for (const [toolName, args] of validCases) {
    const entry = toolRegistry.get(toolName);
    assert.doesNotThrow(() => checkArguments(entry.spec.inputSchema, args), `${toolName} 应放行合法 ID`);
  }
});

test('[MCP] miyoo_batch_mutate：离线批量写入传入 xn- 前缀 preview → 运行时拒绝且合法值放行', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'miyoo-re2-batch-'));
  const home = await mkdtemp(path.join(tmpdir(), 'miyoo-re2-home-'));
  t.after(async () => {
    await rm(dir, { recursive: true, force: true });
    await rm(home, { recursive: true, force: true });
  });

  await mkdir(path.join(dir, 'canvas'), { recursive: true });
  await writeFile(
    path.join(dir, 'canvas/canvas.json'),
    JSON.stringify({ schema: SCHEMA_VERSION, groups: [], pages: [], scenes: [], links: [] }, null, 2),
  );
  await writeFile(
    path.join(dir, 'canvas/layout.json'),
    JSON.stringify({ schema: SCHEMA_VERSION, nodes: {} }, null, 2),
  );

  const call = createCanvasTools({ project: dir, server: 'http://127.0.0.1:1', miyooHomeDir: home });
  await assert.rejects(
    () => call('miyoo_batch_mutate', { boards: [{ boardId: 'home', preview: 'xn-bad' }] }),
    /xn-/,
  );

  const ok = await call('miyoo_batch_mutate', { boards: [{ boardId: 'home', preview: 'pr-12' }] });
  assert.equal(ok.ok, true);
  assert.equal(ok.applied.boards, 1);
});
