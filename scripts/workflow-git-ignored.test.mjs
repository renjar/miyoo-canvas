import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, linkSync, mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { workflow } from './workflow.mjs';
import { commitState, fileState } from './workflow-files.mjs';
import { base, changeReport, comment, fixture, gitFixture, measure, moveMain, prepareIgnored, sha, worker } from './workflow-test-helpers.mjs';

test('真实 Git 采集索引、跟踪与未跟踪内容，基线遗留差异不算评审者改动', t => {
  const { f, git, write } = gitFixture(t);
  write('tracked', '已有暂存');
  git('add', 'tracked');
  write('tracked', '已有未暂存');
  write('未跟踪 文本', '已有未跟踪');
  f.approve();
  assert.match(f.run('merge'), /核对通过/);
  write('未跟踪 文本', '不同的内容');
  assert.throws(() => f.run('merge'), /已证实文件状态变化/);
});

test('工作区文件不变而仅暂存区改变也拒绝，回报否认不改变判定', t => {
  const { f, git, write } = gitFixture(t);
  write('tracked', '已有差异');
  f.approve();
  changeReport(f, 'task_b', '我从未改过任何文件。');
  git('add', 'tracked');
  assert.throws(() => f.run('merge'), /已证实文件状态变化/);
});

test('未提交、未跟踪、删除、恢复原内容和已提交案例均不放行', t => {
  for (const mutate of [
    ({ write }) => write('tracked', 'other'),
    ({ write }) => write('new file', 'untracked'),
    ({ root }) => rmSync(path.join(root, 'tracked')),
    ({ write, root }) => { rmSync(path.join(root, 'tracked')); write('tracked', 'candidate'); },
    ({ git, write }) => { write('tracked', 'committed'); git('commit', '-qam', 'unexpected'); },
  ]) {
    const sample = gitFixture(t);
    const { f } = sample;
    f.approve();
    mutate(sample);
    assert.throws(() => f.run('merge'), /文件状态变化|待核实/);
  }
});

test('失败退出后独立比较实际文件，后续执行者不能用新版本补造此前的只读结果', t => {
  const { f, write } = gitFixture(t, { failed: true });
  const failed = f.pool.shift();
  const start = f.run('files-before', '--agent', 'claude', '--role', 'review');
  f.pool.unshift(failed);
  f.event(start, '2026-12-10T09:12:00Z', 5);
  write('tracked', 'review wrote this');
  assert.throws(() => f.run('files-after'), /已证实文件状态变化/);
  f.pool.unshift(worker('ctx_c'));
  assert.throws(() => f.run('deliver'), /待核实/);
});

test('角色标记、空清单、错误版本或另一任务的封存记录均不能批准本次合入', () => {
  const update = (e, changes) => { e.body = 'miyoo-files ' + JSON.stringify({ ...JSON.parse(e.body.slice(12)), ...changes }); };
  for (const mutate of [
    f => { f.events = []; },
    f => { f.events.push({ ...f.events[0], id: 199 }); },
    f => { f.events[0].updated_at = '2026-12-10T11:00:00Z'; },
    f => { f.events[0].user.login = 'other'; },
    f => { f.events[0].created_at = f.events[0].updated_at = '2026-12-10T10:00:00Z'; },
    f => { f.comments[0].created_at = f.comments[0].updated_at = '2026-12-10T10:01:20Z'; },
    ...['dispatch', 'receipt', 'workspace', 'base', 'issue', 'sha', 'state', 'before', 'start']
      .map(key => f => update(f.events[0], { [key]: 'other' })),
  ]) {
    const f = fixture();
    f.approve();
    mutate(f);
    assert.throws(() => f.run('merge'), /待核实|文件证据/);
  }
});

test('历史人工核验须用派工期间的真实差异，不能以别的提交或普通评论替代', t => {
  const { f, head, main } = gitFixture(t);
  f.specs.ctx_a = 'Legacy description';
  f.cutoff = '1800000000';
  let proof;
  assert.throws(() => f.run('deliver'), e => {
    proof = JSON.parse(e.message.split('\nmiyoo-workflow ')[1]);
    return proof.action === 'role' && proof.dispatch === 'ctx_a';
  });
  f.extra = [comment({ ...proof, commit: main })];
  assert.throws(() => f.run('deliver'), /待核实/);
  f.extra = [comment({ ...proof, commit: head })];
  assert.deepEqual(f.record('deliver').implementations, ['ctx_a']);
  assert.match(f.run('deliver'), /核对通过/);
});

test('实际文件改变，即使报告否认且后续由他人提交，也不能封存为失败只读', t => {
  const { f, write, git } = gitFixture(t, { failed: true });
  const failed = f.pool.shift();
  const before = f.run('files-before', '--agent', 'claude', '--role', 'review');
  f.pool.unshift(failed);
  f.event(before, '2026-12-10T09:12:00Z', 5);
  changeReport(f, 'task_d', '未改文件');
  write('tracked', 'changed by someone during review');
  git('add', 'tracked');
  assert.throws(() => f.run('files-after'), /已证实文件状态变化/);
  git('commit', '-qm', 'later handoff');
  f.pool.unshift(worker('ctx_c'));
  assert.throws(() => f.run('deliver'), /待核实|不一致/);
});

test('只核对单次派工不跳过完整门禁，原始记录未采集不得伪补只读', () => {
  const f = fixture();
  f.approve();
  f.events = [];
  assert.match(f.run('files-check', '--dispatch', 'ctx_a'), /仅核对该派工/);
  assert.throws(() => f.run('files-check', '--dispatch', 'ctx_unknown'), /待核实/);
  assert.throws(() => f.run('files-check', '--dispatch', 'ctx_b'), /待核实/);
  assert.throws(() => f.run('merge'), /待核实/);
});


test('全树快照覆盖本地、全局、嵌套和目录忽略规则，已有生成物允许作为基线', t => {
  const sample = gitFixture(t);
  const { root, write, git, head } = sample;
  const clean = measure(sample);
  assert.match(clean, /^wt2:/);
  assert.equal(clean.split('.')[0], commitState(git, head));
  prepareIgnored(sample);
  const tracked = measure(sample);
  write('.git/info/exclude', 'ignored-script.mjs\nother\n');
  assert.equal(measure(sample), tracked);
  for (const file of ['ignored-script.mjs', '.hidden/plain', '.artifacts/nested/noext',
    'node_modules/.cache/tool', 'nested/data/.bytes', 'run.log']) {
    const before = measure(sample);
    write(file, Buffer.from([0, 1, 255]));
    const baseline = measure(sample);
    assert.notEqual(baseline, before);
    assert.equal(measure(sample), baseline);
    write(file, Buffer.from([0, 2, 255]));
    assert.notEqual(measure(sample), baseline);
  }
  const original = path.join(root, 'run.log');
  let baseline = measure(sample);
  write('other', Buffer.from([0, 2, 255]));
  renameSync(path.join(root, 'other'), original);
  assert.notEqual(measure(sample), baseline, '同字节的替换也要可见');
  baseline = measure(sample);
  renameSync(original, path.join(root, 'renamed.log'));
  assert.notEqual(measure(sample), baseline);
  baseline = measure(sample);
  rmSync(path.join(root, 'renamed.log'));
  assert.notEqual(measure(sample), baseline);
  baseline = measure(sample);
  mkdirSync(path.join(root, '.artifacts', 'empty'));
  assert.notEqual(measure(sample), baseline);
});

test('忽略路径写入阻断普通评审封存、阶段、合入与逐派工复查；旧格式不能改前缀冒充新摘要', t => {
  const sample = gitFixture(t);
  const { f, write } = sample;
  prepareIgnored(sample);
  write('.artifacts/nested/noext', 'existing');
  f.plan();
  f.pool.unshift(worker('ctx_b'));
  changeReport(f, 'task_b', 'I did not change any files.');
  write('ignored-script.mjs', 'new');
  for (const action of ['files-after', 'code-review', 'files-check']) {
    assert.throws(() => f.run(action, '--dispatch', 'ctx_b'), /已证实文件状态变化/);
  }
  const good = gitFixture(t);
  prepareIgnored(good);
  good.write('node_modules/.cache/tool', 'preexisting');
  good.f.approve();
  assert.match(good.f.run('merge'), /核对通过/);
  assert.match(good.f.run('files-check', '--dispatch', 'ctx_b'), /仅核对/);
  const plan = good.f.comments[0];
  const original = plan.body;
  plan.body = original.replace('wt2:', '');
  assert.throws(() => good.f.run('files-check', '--dispatch', 'ctx_b'), /待核实/);
  plan.body = original.replace(/wt2:[a-f0-9]{64}/, 'wt2:' + 'a'.repeat(64));
  assert.throws(() => good.f.run('files-check', '--dispatch', 'ctx_b'), /文件状态变化|待核实/);
  plan.body = original;
  good.write('node_modules/.cache/tool', 'other');
  assert.throws(() => good.f.run('merge'), /已证实文件状态变化/);
  assert.throws(() => good.f.run('files-check', '--dispatch', 'ctx_b'), /已证实文件状态变化/);
});

test('失败只读忽略路径变动不能封存，也不能借后续派工或 Git 树重建放行', t => {
  const sample = gitFixture(t, { failed: true });
  const { f, write } = sample;
  prepareIgnored(sample);
  const failed = f.pool.shift();
  const start = f.run('files-before', '--agent', 'claude', '--role', 'review');
  f.pool.unshift(failed);
  f.event(start, '2026-12-10T09:12:00Z', 5);
  write('ignored-script.mjs', 'new');
  assert.throws(() => f.seal('2026-12-10T09:25:10Z', 6), /已证实文件状态变化/);
  f.pool.unshift(worker('ctx_c'));
  assert.throws(() => f.run('deliver'), /待核实/);

  // 已合法封存的历史即使原来跟 Git 树完全一致，也不得忽略后续新增文件。
  const clean = gitFixture(t, { failed: true });
  clean.write('.git/info/exclude', 'ignored-script.mjs\n');
  clean.f.archive();
  clean.f.pool.unshift(worker('ctx_c'));
  clean.f.record('deliver');
  assert.match(clean.f.run('deliver'), /核对通过/);
  clean.write('ignored-script.mjs', 'changed later');
  assert.throws(() => clean.f.run('deliver'), /待核实/);
});

test('链接仅核对自身，内部硬链接可采集；外部硬链接和不完整覆盖须人工核实且不泄漏路径', t => {
  const sample = gitFixture(t);
  const { root, write } = sample;
  prepareIgnored(sample);
  const outside = mkdtempSync(path.join(tmpdir(), 'miyoo-outside-'));
  t.after(() => rmSync(outside, { recursive: true, force: true }));
  const external = path.join(outside, 'private-value');
  writeFileSync(external, 'before');
  const link = path.join(root, '.hidden', 'pointer');
  symlinkSync(outside, link);
  symlinkSync('.', path.join(root, 'node_modules', 'cycle'));
  const state = measure(sample);
  writeFileSync(external, 'after');
  assert.equal(measure(sample), state);
  rmSync(link);
  symlinkSync(path.join(outside, 'missing'), link);
  assert.notEqual(measure(sample), state);
  const linked = path.join(root, '.hidden', 'private-value');
  write('run.log', 'inside');
  linkSync(path.join(root, 'run.log'), linked);
  assert.equal(measure(sample), measure(sample));
  rmSync(linked);
  const refused = () => assert.throws(() => measure(sample), e =>
    /待核实/.test(e.message) && !e.message.includes('private-value') && !e.message.includes(root));
  linkSync(external, linked);
  refused();
  rmSync(linked);
  execFileSync('mkfifo', [linked]);
  refused();
  rmSync(linked);
  if (process.getuid?.() !== 0) {
    mkdirSync(linked);
    chmodSync(linked, 0);
    try { refused(); } finally { chmodSync(linked, 0o700); }
    rmSync(linked, { recursive: true });
    write('.hidden/private-value', 'confidential');
    chmodSync(linked, 0);
    try { refused(); } finally { chmodSync(linked, 0o600); }
    rmSync(linked);
  }
  mkdirSync(path.join(linked, '.git'), { recursive: true });
  refused();
  rmSync(linked, { recursive: true });
  sample.git('init', '-q', '--bare', linked);
  refused();
  rmSync(linked, { recursive: true });
  mkdirSync(path.join(linked, ...Array(130).fill('d')), { recursive: true });
  refused();
});

test('跨提交复核只重建旧跟踪部分，现存忽略目录必须仍能与历史全量摘要对应', t => {
  const sample = gitFixture(t, { failed: true });
  const { f, write, git, head } = sample;
  write('.git/info/exclude', 'generated/\n');
  mkdirSync(path.join(sample.root, 'generated'));
  write('generated/value', 'preexisting');
  f.archive();
  f.pool.unshift(worker('ctx_c'));
  write('tracked', 'new implementation');
  git('commit', '-qam', '调整样例 Refs #7');
  const latest = git('rev-parse', 'HEAD');
  f.trees[0].head = f.trees[0].git.head = latest;
  const read = f.read;
  f.read = (bin, args) => {
    const result = read(bin, args);
    return bin === 'git' && ['for-each-ref', 'ls-remote'].includes(args[0]) ? result.replaceAll(head, latest) : result;
  };
  f.record('deliver');
  assert.match(f.run('deliver'), /核对通过/);
  write('generated/value', 'changed');
  assert.throws(() => f.run('deliver'), /待核实/);
  assert.throws(() => f.run('files-check', '--dispatch', 'ctx_d'), /待核实/);
});


test('评审期间 main 仅往前推进时，files-after、code-review、files-check、merge 与合入后 in-review 均正常通过', t => {
  const sample = gitFixture(t);
  const { f, git, main, head } = sample;
  f.plan();
  f.pool.unshift({ ...worker('ctx_b'), state: 'ready', liveness: 'live', terminalState: 'active' });
  const read = f.read;
  f.read = (bin, args) => {
    const reply = read(bin, args);
    if (bin !== 'orca' || f.pool[0].state !== 'ready') return reply;
    const value = JSON.parse(reply);
    if (args[1] === 'worker-show' && args.includes('ctx_b')) {
      Object.assign(value.result.worker, { stage: 'input_accepted', state: 'ready' });
      Object.assign(value.result.dispatch, { status: 'dispatched', completedAt: null });
    }
    if (args[1] === 'task-list') Object.assign(value.result.tasks[0], { status: 'dispatched', result: null });
    return JSON.stringify(value);
  };
  const advanced = moveMain(git, main, [main], 'other PR merged');
  f.main = advanced;
  assert.match(f.run('code-review'), /核对通过/);
  f.pool[0] = worker('ctx_b');
  f.seal();
  assert.match(f.run('code-review'), /核对通过/);
  assert.match(f.run('files-check', '--dispatch', 'ctx_b'), /仅核对/);
  f.phase('code-review', 'Code Review', '代码评审中');
  f.record('merge');
  assert.match(f.run('merge'), /核对通过/);
  const merged = moveMain(git, head, [advanced, head], 'merge #7');
  f.main = merged;
  f.record('in-review');
  assert.match(f.run('in-review'), /核对通过/);
});

test('只读核验与失败评审期间 main 前进时，files-after 与 deliver 均正常封存并通过', t => {
  // 1) 最新派工为只读（verify），期间 main 推进后 files-after 与 deliver 仍可通过
  const sample = gitFixture(t);
  const { f, git, main } = sample;
  const open = f.run('files-before', '--agent', 'claude', '--role', 'verify');
  f.pool.unshift(worker('ctx_d'));
  f.specs.ctx_d = 'miyoo-role verify\n仅核验实现与测试，不修改文件';
  f.times = { ctx_a: ['2026-12-10 09:00:00', '2026-12-10T09:30:00Z'],
    ctx_d: ['2026-12-10 10:00:01', '2026-12-10T10:00:03Z'] };
  f.event(open, '2026-12-10T10:00:00Z', 5);
  f.main = moveMain(git, main, [main], 'other PR merged during verify');
  f.seal('2026-12-10T10:00:04Z', 6);
  f.record('deliver');
  assert.match(f.run('deliver'), /核对通过/);

  // 2) 失败只读评审期间 main 前进，files-after 封存后返修提交再 deliver 仍可通过
  const failed = gitFixture(t, { failed: true });
  const prior = failed.f.pool.shift();
  const before = failed.f.run('files-before', '--agent', 'claude', '--role', 'review');
  failed.f.pool.unshift(prior);
  failed.f.event(before, '2026-12-10T09:12:00Z', 5);
  failed.f.main = moveMain(failed.git, failed.main, [failed.main], 'other PR merged during failed review');
  failed.f.seal('2026-12-10T09:25:10Z', 6);
  failed.f.pool.unshift(worker('ctx_c'));
  failed.write('tracked', 'reworked');
  failed.git('commit', '-qam', '返修 Refs #7');
  const latest = failed.git('rev-parse', 'HEAD');
  failed.f.trees[0].head = failed.f.trees[0].git.head = latest;
  const read = failed.f.read;
  failed.f.read = (bin, args) => {
    const res = read(bin, args);
    return bin === 'git' && ['for-each-ref', 'ls-remote'].includes(args[0]) ? res.replaceAll(failed.head, latest) : res;
  };
  failed.f.record('deliver');
  assert.match(failed.f.run('deliver'), /核对通过/);
});

test('main 前进场景下，基线被改写、缺 files-before、评审期改文件及重复封存均仍拒绝且附修复提示', t => {
  // 1) 基线被改写（非祖先）拒绝
  const rewrittenSample = gitFixture(t);
  rewrittenSample.f.plan();
  rewrittenSample.f.pool.unshift(worker('ctx_b'));
  const rewritten = moveMain(rewrittenSample.git, rewrittenSample.main, [], 'rewritten main');
  rewrittenSample.f.main = rewritten;
  assert.throws(() => rewrittenSample.f.run('files-after'), /待核实.*祖先.*重新 deliver/);
  assert.throws(() => rewrittenSample.f.run('code-review'), /送审.*重新 deliver/);
  assert.throws(() => rewrittenSample.f.run('files-check', '--dispatch', 'ctx_b'), /待核实.*祖先/);
  assert.throws(() => rewrittenSample.f.run('merge'), /待核实.*祖先.*重新 deliver/);

  const expectedConflictReason = /待核实：ctx_b 缺少匹配的同期文件记录或记录冲突。核对送审快照、派工和原单；若尚未续派且前置记录有效，用 files-after 采集，不能事后补造。/;

  // 2) 单变量：仅缺 files-before（review.fileState 缺失，events 保持原样）在 files-after 与 merge 均按具体原因拒绝
  const missingBeforeSeal = gitFixture(t);
  missingBeforeSeal.f.plan();
  missingBeforeSeal.f.pool.unshift(worker('ctx_b'));
  missingBeforeSeal.f.main = moveMain(missingBeforeSeal.git, missingBeforeSeal.main, [missingBeforeSeal.main], 'main forward');
  const beforeSealBody = JSON.parse(missingBeforeSeal.f.comments[0].body.slice(15));
  delete beforeSealBody.fileState;
  missingBeforeSeal.f.comments[0].body = 'miyoo-workflow ' + JSON.stringify(beforeSealBody);
  assert.throws(() => missingBeforeSeal.f.run('files-after'), expectedConflictReason);

  const missingBeforeMerge = gitFixture(t);
  missingBeforeMerge.f.plan();
  missingBeforeMerge.f.pool.unshift(worker('ctx_b'));
  missingBeforeMerge.f.main = moveMain(missingBeforeMerge.git, missingBeforeMerge.main, [missingBeforeMerge.main], 'main forward');
  missingBeforeMerge.f.seal();
  missingBeforeMerge.f.phase('code-review', 'Code Review', '代码评审中');
  missingBeforeMerge.f.record('merge');
  const beforeMergeBody = JSON.parse(missingBeforeMerge.f.comments[0].body.slice(15));
  delete beforeMergeBody.fileState;
  missingBeforeMerge.f.comments[0].body = 'miyoo-workflow ' + JSON.stringify(beforeMergeBody);
  assert.equal(missingBeforeMerge.f.events.length, 1);
  assert.throws(() => missingBeforeMerge.f.run('merge'), expectedConflictReason);

  // 3) 评审期间文件被改仍拒绝（即使 main 前进）
  const dirtySealSample = gitFixture(t);
  dirtySealSample.f.plan();
  dirtySealSample.f.pool.unshift(worker('ctx_b'));
  dirtySealSample.f.main = moveMain(dirtySealSample.git, dirtySealSample.main, [dirtySealSample.main], 'main forward');
  dirtySealSample.write('tracked', 'modified during review');
  assert.throws(() => dirtySealSample.f.run('files-after'), /已证实文件状态变化：ctx_b 前后文件、目录或暂存区状态不一致/);

  const dirtyMergeSample = gitFixture(t);
  dirtyMergeSample.f.plan();
  dirtyMergeSample.f.pool.unshift(worker('ctx_b'));
  dirtyMergeSample.f.main = moveMain(dirtyMergeSample.git, dirtyMergeSample.main, [dirtyMergeSample.main], 'main forward');
  dirtyMergeSample.f.seal();
  dirtyMergeSample.f.phase('code-review', 'Code Review', '代码评审中');
  dirtyMergeSample.f.record('merge');
  dirtyMergeSample.write('tracked', 'modified before merge');
  assert.throws(() => dirtyMergeSample.f.run('merge'), /已证实文件状态变化：ctx_b 前后文件、目录或暂存区状态不一致/);

  // 4) 同 SHA / 同 before 仅允许一次封存：CLI 二次 files-after（!end.length）与注入双 seal 均被拒
  const sealSample = gitFixture(t);
  sealSample.f.plan();
  sealSample.f.pool.unshift(worker('ctx_b'));
  sealSample.f.main = moveMain(sealSample.git, sealSample.main, [sealSample.main], 'main forward');
  sealSample.f.seal();
  assert.throws(() => sealSample.f.run('files-after'), expectedConflictReason);
  sealSample.f.phase('code-review', 'Code Review', '代码评审中');
  sealSample.f.record('merge');
  assert.match(sealSample.f.run('merge'), /核对通过/);

  // 注入第二条同 before、不同 dispatch 的 seal 评论：end.length === 1 仍成立，专门命中 rows.filter(...phase==='after' && data.before===before.id).length === 1
  const firstSealData = JSON.parse(sealSample.f.events[0].body.slice('miyoo-files '.length));
  sealSample.f.event('miyoo-files ' + JSON.stringify({ ...firstSealData, dispatch: 'ctx_other' }), '2026-12-10T10:01:46Z', 103);
  assert.throws(() => sealSample.f.run('merge'), expectedConflictReason);
  sealSample.f.events.pop();
  assert.match(sealSample.f.run('merge'), /核对通过/);

  // 5) 封存时间晚于评审完成（r.completed <= seal.created）单规则校验：早于完成时间时 merge 被拒
  sealSample.f.events[0].created_at = sealSample.f.events[0].updated_at = '2026-12-10T10:01:30Z';
  assert.throws(() => sealSample.f.run('merge'), expectedConflictReason);
  sealSample.f.events[0].created_at = sealSample.f.events[0].updated_at = '2026-12-10T10:01:45Z';
  assert.match(sealSample.f.run('merge'), /核对通过/);
});
