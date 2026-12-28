import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkTypecheckBaseline, runTscBuild } from './check-typecheck.mjs';

const repoRoot = fileURLToPath(new URL('../', import.meta.url));
const tscBin = path.join(repoRoot, 'node_modules/typescript/bin/tsc');

test('实测 当前仓库通过渐进类型检查棘轮与全仓 tsc -b', () => {
  runTscBuild(repoRoot);
  const result = checkTypecheckBaseline(repoRoot);
  assert.equal(result.ok, true, result.errors.join('\n'));
});

test('反向拦截 2：向 @miyoo/schema 传入错误类型参数时 tsc 精准阻断', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'miyoo-typecheck-schema-'));
  try {
    const schemaEntry = path.join(repoRoot, 'packages/schema/src/validate-schema.mjs');
    const badFile = path.join(dir, 'bad-caller.mjs');
    await writeFile(
      badFile,
      `// @ts-check\nimport { validateDocument } from ${JSON.stringify(schemaEntry)};\nvalidateDocument('not-a-valid-doc-name', {});\n`,
      'utf8',
    );
    await writeFile(
      path.join(dir, 'tsconfig.json'),
      JSON.stringify({
        compilerOptions: {
          target: 'ES2023',
          module: 'NodeNext',
          moduleResolution: 'NodeNext',
          strict: true,
          allowJs: true,
          checkJs: true,
          noEmit: true,
          skipLibCheck: true,
        },
        include: ['./bad-caller.mjs'],
      }, null, 2),
      'utf8',
    );

    assert.throws(
      () => execFileSync(process.execPath, [tscBin, '-p', path.join(dir, 'tsconfig.json'), '--pretty', 'false'], {
        encoding: 'utf8',
        stdio: 'pipe',
      }),
      error => error.status !== 0 && /TS2345|not-a-valid-doc-name/.test(String(error.stdout) + String(error.stderr)),
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('反向拦截 2：新建无 // @ts-check 的 .mjs 文件被渐进棘轮阻断，补上 // @ts-check 后放行', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'miyoo-typecheck-ratchet-'));
  try {
    await mkdir(path.join(dir, 'packages/server/src'), { recursive: true });
    await mkdir(path.join(dir, 'scripts'), { recursive: true });
    await writeFile(
      path.join(dir, 'scripts/typecheck-baseline.json'),
      JSON.stringify({ version: 1, uncheckedFiles: ['packages/server/src/legacy.mjs'] }, null, 2),
      'utf8',
    );
    await writeFile(path.join(dir, 'packages/server/src/legacy.mjs'), 'export const legacy = 1;\n', 'utf8');
    await writeFile(path.join(dir, 'packages/server/src/new-feature.mjs'), 'export const x = 1;\n', 'utf8');

    const blocked = checkTypecheckBaseline(dir);
    assert.equal(blocked.ok, false);
    assert.deepEqual(blocked.added, ['packages/server/src/new-feature.mjs']);
    assert.ok(blocked.errors.some(e => e.includes('packages/server/src/new-feature.mjs')));

    await writeFile(path.join(dir, 'packages/server/src/new-feature.mjs'), '// @ts-check\nexport const x = 1;\n', 'utf8');
    const passed = checkTypecheckBaseline(dir);
    assert.equal(passed.ok, true);
    assert.deepEqual(passed.added, []);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
