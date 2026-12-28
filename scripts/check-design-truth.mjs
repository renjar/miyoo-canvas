#!/usr/bin/env node
/**
 * 可移植的品牌与设计真源校验脚本（CI 与本地一致可用）。
 * 直接读取 node_modules/@zhoujieh/miyoo-design/design-truth.json，无需依赖本机 ~/.orca/shared/。
 *
 * 检查项：
 *   1. 全仓禁止出现 bannedAssetPatterns（如 *.v0.svg）命中的废弃旧资产。
 *   2. 仓内同名品牌资产（含 apps/site/public/ 与 packages/canvas/assets/ 等）SHA-256 须与 design-truth.json 一致。
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const defaultTruthPath = path.join(repoRoot, 'node_modules', '@zhoujieh', 'miyoo-design', 'design-truth.json');
const skipDirs = new Set(['node_modules', '.git', 'dist', '.next', 'coverage']);

function sha256(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function globToRegex(pattern) {
  const esc = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
  return new RegExp(`^${esc}$`, 'i');
}

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (skipDirs.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (entry.isFile()) out.push(full);
  }
  return out;
}

export function checkDesignTruth({ root = repoRoot, truthPath = defaultTruthPath } = {}) {
  const absRoot = path.resolve(root);
  const absTruth = path.resolve(truthPath);
  if (!fs.existsSync(absTruth)) {
    return {
      ok: false,
      checked: [],
      errors: [`MISSING_TRUTH: 未找到设计真源清单 ${path.relative(absRoot, absTruth) || absTruth}`],
    };
  }
  const truth = JSON.parse(fs.readFileSync(absTruth, 'utf8'));
  const bannedRegexes = (truth.bannedAssetPatterns ?? []).map(p => ({ p, re: globToRegex(p) }));
  const brandAssets = truth.brandAssets ?? {};
  const files = walk(absRoot);
  const errors = [];
  const checked = [];

  for (const file of files) {
    const base = path.basename(file);
    const rel = path.relative(absRoot, file).replaceAll('\\', '/');
    for (const { p, re } of bannedRegexes) {
      if (re.test(base)) {
        errors.push(`BANNED_ASSET: ${rel} 命中禁用资产模式 ${p}`);
      }
    }
    if (Object.hasOwn(brandAssets, base)) {
      const expected = brandAssets[base]?.sha256;
      const actual = sha256(file);
      if (actual !== expected) {
        errors.push(`HASH_DRIFT: ${rel} SHA-256 (${actual.slice(0, 12)}) 与 design-truth.json (${String(expected).slice(0, 12)}) 不一致`);
      } else {
        checked.push(rel);
      }
    }
  }

  return { ok: errors.length === 0, checked: checked.sort(), errors: errors.sort() };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const args = process.argv.slice(2);
  const getArg = flag => {
    const i = args.indexOf(flag);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const result = checkDesignTruth({
    root: getArg('--target') ?? repoRoot,
    truthPath: getArg('--truth') ?? defaultTruthPath,
  });
  if (!result.ok) {
    console.error(`[design-truth] 失败（${result.errors.length} 项）：`);
    for (const err of result.errors) console.error('  -', err);
    process.exitCode = 1;
  } else {
    console.log(`[design-truth] 实测通过：0 禁用资产，${result.checked.length} 项品牌资产哈希一致`);
  }
}
