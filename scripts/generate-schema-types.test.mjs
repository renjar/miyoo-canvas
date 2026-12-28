import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkSchemaTypes, generateSchemaTypes } from './generate-schema-types.mjs';

const repoRoot = fileURLToPath(new URL('../', import.meta.url));
const scriptPath = path.join(repoRoot, 'scripts/generate-schema-types.mjs');
const schemaDir = path.join(repoRoot, 'packages/schema/schema');

test('实测 当前仓库 schema-types.d.mts 与 JSON Schema 保持同步且包含关键类型定义', () => {
  const result = checkSchemaTypes();
  assert.equal(result.ok, true, 'schema-types.d.mts 已漂移，请运行 npm run generate:types');
  assert.match(result.generated, /export interface DocumentSchemaMap \{/);
  assert.match(result.generated, /export interface UiNode \{[\s\S]*children\?: UiNode\[\];/);
  assert.match(result.generated, /export type Source = \{[\s\S]*kind: 'url';[\s\S]*kind: 'miniapp';[\s\S]*kind: 'native-app';[\s\S]*kind: 'image';[\s\S]*kind: 'placeholder';/);
  assert.doesNotMatch(result.generated, /not:/);
});

test('反向拦截 1：修改 canvas.schema.json 新增字段但未同步生成类型时 --check 退出码非 0 并报告漂移', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'miyoo-schema-types-'));
  try {
    const tmpSchemaDir = path.join(dir, 'schema');
    const tmpOut = path.join(dir, 'schema-types.d.mts');
    await cp(schemaDir, tmpSchemaDir, { recursive: true });
    await writeFile(tmpOut, generateSchemaTypes(tmpSchemaDir), 'utf8');

    // 先验证未改动前 --check 返回 0
    execFileSync(process.execPath, [scriptPath, '--check', '--schema-dir', tmpSchemaDir, '--out', tmpOut], {
      encoding: 'utf8',
    });

    // 注入漂移：给 canvas.schema.json 加一个新字段
    const canvasSchemaFile = path.join(tmpSchemaDir, 'canvas.schema.json');
    const canvasSchema = JSON.parse(await readFile(canvasSchemaFile, 'utf8'));
    canvasSchema.properties.driftProbeField = { type: 'string' };
    await writeFile(canvasSchemaFile, JSON.stringify(canvasSchema, null, 2), 'utf8');

    assert.throws(
      () => execFileSync(process.execPath, [scriptPath, '--check', '--schema-dir', tmpSchemaDir, '--out', tmpOut], {
        encoding: 'utf8',
        stdio: 'pipe',
      }),
      error => error.status !== 0 && /漂移|不一致/.test(String(error.stderr)),
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
