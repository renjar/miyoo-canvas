import assert from 'node:assert/strict';
import test from 'node:test';
import { compareCoverage, mergeCoverageBaseline, parseLcovSummary } from './check-coverage.mjs';

test('parseLcovSummary 仅统计目标包 src/ 下的行与分支覆盖率', () => {
  const lcov = [
    'SF:src/core.mjs',
    'LF:100',
    'LH:85',
    'BRF:40',
    'BRH:30',
    'end_of_record',
    'SF:test/core.test.mjs',
    'LF:200',
    'LH:200',
    'BRF:10',
    'BRH:10',
    'end_of_record',
  ].join('\n');
  const summary = parseLcovSummary(lcov, '/tmp/miyoo-fake-pkg');
  assert.equal(summary.lines, 85);
  assert.equal(summary.branches, 75);
});

test('compareCoverage 在容差 0.5% 内放行，跌破阈值时精准报错拦截', () => {
  const baseline = {
    tolerance: 0.5,
    packages: {
      '@miyoo/schema': { lines: 88.0, branches: 76.0 },
      '@miyoo/server': { lines: 72.0, branches: 61.0 },
    },
  };

  const withinTol = compareCoverage({
    '@miyoo/schema': { lines: 87.6, branches: 75.6 },
    '@miyoo/server': { lines: 72.0, branches: 61.2 },
  }, baseline);
  assert.equal(withinTol.ok, true);
  assert.deepEqual(withinTol.errors, []);

  const dropped = compareCoverage({
    '@miyoo/schema': { lines: 87.0, branches: 76.0 },
    '@miyoo/server': { lines: 72.0, branches: 60.0 },
  }, baseline);
  assert.equal(dropped.ok, false);
  assert.ok(dropped.errors.some(e => e.includes('@miyoo/schema') && e.includes('行覆盖率跌破基线')));
  assert.ok(dropped.errors.some(e => e.includes('@miyoo/server') && e.includes('分支覆盖率跌破基线')));
});

test('mergeCoverageBaseline 只升不降：新低不会自动拉低既有基线', () => {
  const prev = {
    version: 1,
    tolerance: 0.5,
    packages: {
      '@miyoo/schema': { lines: 88.0, branches: 76.0 },
    },
  };
  const next = mergeCoverageBaseline(prev, {
    '@miyoo/schema': { lines: 85.0, branches: 78.5 },
  });
  assert.equal(next.packages['@miyoo/schema'].lines, 88.0);
  assert.equal(next.packages['@miyoo/schema'].branches, 78.5);
});
