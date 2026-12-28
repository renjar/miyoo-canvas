import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SCHEMA_VERSION, validateDocument } from '../src/index.mjs';
import { DOCUMENT_NAMES, schemas } from '../src/validate-schema.mjs';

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

test('[业务] schema：全部 *.schema.json 的 pattern 均兼容 RE2 → 不含环视与反向引用', () => {
  const violations = [];
  let patternCount = 0;

  for (const name of DOCUMENT_NAMES) {
    walkSchema(schemas[name], `${name}.schema.json#`, (node, pointer) => {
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
});

test('[业务] schema：canvas/changes/profile 改用 not 约束后仍拒绝 xn-、双连字符与保留词', () => {
  const badIds = ['xn-bad', 'xn--puny', 'we--b'];

  for (const id of [...badIds, 'canvas', 'www', 'api', 'miyoo']) {
    assert.ok(
      validateDocument('canvas', {
        schema: SCHEMA_VERSION,
        services: [{ id, container: { kind: 'web' } }],
        scenes: [],
      }).length > 0,
      `canvas.services[].id 应拒绝 ${id}`,
    );
    assert.ok(
      validateDocument('canvas', {
        schema: SCHEMA_VERSION,
        scenes: [{ id: 'scene-one', source: { kind: 'url', service: id, path: '/' } }],
      }).length > 0,
      `canvas.source(url).service 应拒绝 ${id}`,
    );
    assert.ok(
      validateDocument('canvas', {
        schema: SCHEMA_VERSION,
        scenes: [{ id: 'scene-one', source: { kind: 'miniapp', service: id, path: '/' } }],
      }).length > 0,
      `canvas.source(miniapp).service 应拒绝 ${id}`,
    );
    assert.ok(
      validateDocument('canvas', {
        schema: SCHEMA_VERSION,
        scenes: [{
          id: 'scene-one',
          source: { kind: 'native-app', platform: 'ios', route: '/home', liveAttach: { service: id } },
        }],
      }).length > 0,
      `canvas.liveAttach.service 应拒绝 ${id}`,
    );
    assert.ok(
      validateDocument('profile', { schema: SCHEMA_VERSION, id }).length > 0,
      `profile.id 应拒绝 ${id}`,
    );
    assert.ok(
      validateDocument('profile', { schema: SCHEMA_VERSION, id: 'shop-web', slug: id }).length > 0,
      `profile.slug 应拒绝 ${id}`,
    );
    assert.ok(
      validateDocument('profile', {
        schema: SCHEMA_VERSION,
        id: 'shop-web',
        services: [{ id, origin: 'http://127.0.0.1:5173' }],
      }).length > 0,
      `profile.services[].id 应拒绝 ${id}`,
    );
    assert.ok(
      validateDocument('changes', { schema: SCHEMA_VERSION, projectId: id }).length > 0,
      `changes.projectId 应拒绝 ${id}`,
    );
  }

  const sampleHash = 'a'.repeat(64);
  const sampleFrozenAt = '2026-12-27T00:00:00Z';

  for (const id of badIds) {
    assert.ok(
      validateDocument('profile', {
        schema: SCHEMA_VERSION,
        id: 'shop-web',
        agentBindings: { projectId: id },
      }).some(issue => issue.path === '/profile.json/agentBindings/projectId'),
      `profile.agentBindings.projectId 应拒绝 ${id}`,
    );
    assert.ok(
      validateDocument('changes', {
        schema: SCHEMA_VERSION,
        projectId: 'shop-web',
        items: [{ id: 'i1', kind: 'text', projectId: id, sceneId: 'scene-one', status: 'pending', revision: 1 }],
      }).some(issue => issue.path === '/changes.json/items/0/projectId'),
      `changes.items[].projectId 应拒绝 ${id}`,
    );
    assert.ok(
      validateDocument('changes', {
        schema: SCHEMA_VERSION,
        projectId: 'shop-web',
        items: [{ id: 'i1', kind: 'text', projectId: 'shop-web', serviceId: id, sceneId: 'scene-one', status: 'pending', revision: 1 }],
      }).some(issue => issue.path === '/changes.json/items/0/serviceId'),
      `changes.items[].serviceId 应拒绝 ${id}`,
    );
    assert.ok(
      validateDocument('changes', {
        schema: SCHEMA_VERSION,
        projectId: 'shop-web',
        batches: [{ batchId: 'b1', projectId: id, status: 'notified', frozenAt: sampleFrozenAt, payloadHash: sampleHash, frozenItems: [] }],
      }).some(issue => issue.path === '/changes.json/batches/0/projectId'),
      `changes.batches[].projectId 应拒绝 ${id}`,
    );
  }

  assert.deepEqual(
    validateDocument('profile', {
      schema: SCHEMA_VERSION,
      id: 'shop-web',
      slug: 'shop-web',
      services: [{ id: 'shop-web', origin: 'http://127.0.0.1:5173' }],
      agentBindings: { projectId: 'shop-web' },
    }),
    [],
  );
  assert.deepEqual(
    validateDocument('changes', {
      schema: SCHEMA_VERSION,
      projectId: 'shop-web',
      items: [{ id: 'i1', kind: 'text', projectId: 'shop-web', serviceId: 'shop-web', sceneId: 'scene-one', status: 'pending', revision: 1 }],
      batches: [{ batchId: 'b1', projectId: 'shop-web', status: 'notified', frozenAt: sampleFrozenAt, payloadHash: sampleHash, frozenItems: [] }],
    }),
    [],
  );
});
