import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { workflow } from './workflow.mjs';
import { branch, comment, fixture, gitFixture, migrationFixture, retained, row, sharedFixture, tree, worker } from './workflow-test-helpers.mjs';

test('无区暂停和历史迁移用真实 CLI 串接下游，拒绝零次，合法领单与复审合入各一次', t => {
  const dir = mkdtempSync(path.join(tmpdir(), 'miyoo-gates-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(path.join(dir, 'miyoo-dispatch.lock'));
  writeFileSync(path.join(dir, 'miyoo-dispatch.lock/owner'), 'r\n');
  function check(f, argv, refusal) {
    const replies = {};
    const invoke = () => workflow(argv, (bin, args) => {
      const raw = args[0] === 'rev-parse' ? dir : f.read(bin, args);
      replies[JSON.stringify([bin, ...args])] = raw;
      return raw;
    }, f.owner);
    if (refusal) assert.throws(invoke, refusal);
    else assert.match(invoke(), /通过/);
    for (const bin of ['orca', 'gh', 'git']) {
      writeFileSync(path.join(dir, bin), '#!' + process.execPath + '\nconst map=' + JSON.stringify(replies) +
        ';const value=map[JSON.stringify(["' + bin + '",...process.argv.slice(2)])];' +
        'if(value===undefined)process.exit(99);process.stdout.write(value);\n', { mode: 0o700 });
    }
    const result = spawnSync('/bin/sh', ['-c', '"$@" && echo downstream', 'test', process.execPath,
      'scripts/workflow.mjs', ...argv], { cwd: new URL('../', import.meta.url), encoding: 'utf8', env: { PATH: dir } });
    assert.equal(result.status, refusal ? 1 : 0, result.stderr);
    if (refusal) assert.match(result.stderr, refusal);
    assert.equal(result.stdout.split('\n').filter(line => line === 'downstream').length, refusal ? 0 : 1);
  }
  const shared = sharedFixture();
  const claim = ['claim', '7', '--run', 'r'];
  check(shared, claim, /四席/);
  shared.reconcile();
  shared.record('claim');
  check(shared, claim);
  shared.lastEvent++;
  check(shared, claim, /四席/);
  const f = migrationFixture('failed');
  f.reconcile();
  f.deliver();
  check(f, ['deliver', '7']);
  f.approve();
  check(f, ['merge', '7']);
  f.editList = w => { w.resource.endpointId = 'wrong'; };
  check(f, ['merge', '7'], /缺证/);
});

test('#48 现场1与防造假边界：首行格式错或缺标记可用仓主补登并在同区送审合入，禁止越权与自审', t => {
  for (const spec of ['先说明任务背景\nmiyoo-role implement', '忘了写角色标记的任务书']) {
    const sample = gitFixture(t);
    const { f } = sample;
    f.specs.ctx_a = spec;
    let template;
    assert.throws(() => f.run('deliver'), e => {
      template = JSON.parse(e.message.split('\nmiyoo-workflow ')[1]);
      return template.action === 'role' && template.dispatch === 'ctx_a';
    });

    // 非仓主、编辑、空理由、占位理由、未知派工、篡改只读均拒绝
    const backReg = (fields, overrides = {}) => {
      const entry = { ...comment({ ...template, ...fields }, 1), ...overrides };
      entry.created_at = entry.updated_at = '2026-12-10T10:00:02Z';
      if (overrides.updated_at) entry.updated_at = overrides.updated_at;
      return entry;
    };
    f.extra = [backReg({ role: 'implement', reason: '非仓主评论' }, { user: { login: 'outsider' }, author_association: 'NONE' })];
    assert.throws(() => f.run('deliver'), /角色证据/);
    f.extra = [backReg({ role: 'implement', reason: '已编辑评论' }, { updated_at: '2026-12-10T10:00:03Z' })];
    assert.throws(() => f.run('deliver'), /角色证据/);
    f.extra = [backReg({ role: 'implement', reason: '   ' })];
    assert.throws(() => f.run('deliver'), /角色证据/);
    f.extra = [backReg({ role: 'implement', reason: template.reason })];
    assert.throws(() => f.run('deliver'), /角色证据/);
    f.extra = [backReg({ dispatch: 'ctx_unknown', role: 'implement', reason: '未知派工' })];
    assert.throws(() => f.run('deliver'), /未知派工/);
    f.extra = [backReg({ role: 'review', reason: '尝试伪造只读' })];
    assert.throws(() => f.run('deliver'), /角色证据|同期文件|不能补登为只读/);

    // 仓主按 dispatch + role + reason 补登后，同工作区正常 deliver -> review -> code-review -> merge -> in-review
    f.extra = [backReg({ role: 'implement', reason: '任务书首行未按规范放置，核对为实际实现派工' })];
    assert.deepEqual(f.record('deliver').implementations, ['ctx_a']);
    const deliverEntry = f.comments.pop();
    deliverEntry.id = 10;
    deliverEntry.created_at = deliverEntry.updated_at = '2026-12-10T10:00:05Z';
    f.extra.push(deliverEntry);
    assert.match(f.run('deliver'), /核对通过/);
    f.approve();
    assert.match(f.run('merge'), /核对通过/);
    f.main = sample.head;
    f.record('in-review');
    assert.match(f.run('in-review'), /核对通过/);
  }

  // 安全边界：即使存在前置 files-before，也不允许将实现者或其同类型代理补登为独立评审
  const selfReview = gitFixture(t);
  const { f: g } = selfReview;
  g.agents.ctx_a = 'claude';
  g.deliver();
  const openBefore = g.run('files-before', '--agent', 'claude', '--role', 'review');
  const beforeComment = comment(openBefore, 11);
  beforeComment.created_at = beforeComment.updated_at = '2026-12-10T10:01:00Z';
  g.events.push(beforeComment);
  g.pool.unshift(worker('ctx_b'));
  g.agents.ctx_b = 'claude';
  g.specs.ctx_b = '补充背景\n只读评审';
  g.commits = selfReview.head + ' 1796892600';
  let roleTpl;
  assert.throws(() => g.seal(), e => {
    roleTpl = JSON.parse(e.message.split('\nmiyoo-workflow ')[1]);
    return roleTpl.action === 'role' && roleTpl.dispatch === 'ctx_b';
  });
  const badRole = comment({ ...roleTpl, role: 'review', reason: '试图把实现同型代理补登为独立评审' }, 99);
  badRole.created_at = badRole.updated_at = '2026-12-10T10:01:50Z';
  g.comments.push(badRole);
  g.seal();
  assert.throws(() => g.run('deliver'), /不能将实现者或其同类型代理补登为本提交的独立评审/);
});

test('#48 现场1续：首行格式错的评审派工（已有同期文件快照）补登后可送审合入，无前置快照仍拒绝', t => {
  const sample = gitFixture(t);
  const { f } = sample;
  f.plan();
  f.specs.ctx_b = '请独立评审本提交\nmiyoo-role review\n' + f.specs.ctx_b.split('\n').find(l => l.startsWith('miyoo-review '));
  f.pool.unshift(worker('ctx_b'));
  let roleTpl;
  assert.throws(() => f.seal(), e => {
    roleTpl = JSON.parse(e.message.split('\nmiyoo-workflow ')[1]);
    return roleTpl.action === 'role' && roleTpl.dispatch === 'ctx_b';
  });
  const reg = comment({ ...roleTpl, role: 'review', reason: '评审任务书首行多了说明行' }, 98);
  reg.created_at = reg.updated_at = '2026-12-10T10:01:50Z';
  f.comments.push(reg);
  f.seal();
  assert.match(f.run('code-review'), /核对通过/);
  f.phase('code-review', 'Code Review', '代码评审中');
  f.record('merge');
  assert.match(f.run('merge'), /核对通过/);

  // 去掉前置 files-before 快照后，补登 review 仍因无同期文件证据被拒
  f.comments.shift();
  assert.throws(() => f.run('merge'), /缺少本轮同版本|缺少匹配的同期文件记录/);
});

test('#48 现场2：orchestration send 追加任务自动继承原任务角色，无原角色或只读越界修改报错清晰', () => {
  const f = fixture();
  retained(f);
  f.agents.ctx_a = 'antigravity';
  f.agents.ctx_c = 'antigravity';
  const read = f.read;
  f.read = (bin, args) => {
    const raw = read(bin, args);
    if (bin !== 'orca') return raw;
    if (args[1] === 'worker-show' || args[1] === 'worker-list') {
      return raw.replaceAll('"provider":{"id":"codex"}', '"provider":{"id":"antigravity"}')
        .replaceAll('"agent":"codex"', '"agent":"antigravity"');
    }
    if (args[0] === 'agent') {
      return raw.replaceAll('"agent":"codex"', '"agent":"antigravity"');
    }
    return raw;
  };
  // ctx_c 是对已完成 ctx_a 用 orchestration send 追加的任务，未带 miyoo-role
  f.specs.ctx_c = '请顺便把测试里的空行去掉';
  f.deliver();
  assert.deepEqual(JSON.parse(f.extra[0].body.slice(15)).implementations, ['ctx_c', 'ctx_a']);
  assert.match(f.run('deliver'), /核对通过/);
  f.approve();
  assert.match(f.run('merge'), /核对通过/);

  // 原任务 ctx_a 也缺角色且未补登时，追加任务报错明确指出原派工并提供补登模板
  f.specs.ctx_a = '原任务也忘了标记';
  assert.throws(() => f.run('deliver'), /ctx_c 追加任务无法继承原派工 ctx_a 的角色/);

  // 只读会话（verify）上的追加任务若发生代码修改，拒绝继承只读并提供补登 implement 模板
  const ro = fixture();
  retained(ro);
  ro.agents.ctx_a = 'claude';
  ro.agents.ctx_c = 'claude';
  const roRead = ro.read;
  ro.read = (bin, args) => {
    const raw = roRead(bin, args);
    if (bin !== 'orca') return raw;
    return raw.replaceAll('"codex"', '"claude"');
  };
  ro.specs.ctx_a = 'miyoo-role verify\n仅只读核验';
  ro.specs.ctx_c = '顺便检查边界';
  ro.files.ctx_c = ['scripts/changed.mjs'];
  ro.times = { ctx_a: ['2026-12-10 09:00:00', '2026-12-10T09:10:00Z'],
    ctx_c: ['2026-12-10 10:00:01', '2026-12-10T10:00:03Z'] };
  const ctxC = ro.pool.shift();
  const ctxA = ro.pool.shift();
  const open = ro.run('files-before', '--agent', 'claude', '--role', 'verify');
  ro.pool.unshift(ctxA);
  ro.event(open, '2026-12-10T08:59:59Z', 5);
  ro.seal('2026-12-10T09:10:05Z', 6);
  ro.pool.unshift(ctxC);
  assert.throws(() => ro.run('deliver'), /追加任务继承了只读角色（verify），但检测到提交或文件修改/);
});

test('#48 现场3与现场4：他单待验收工作区回收、备注错位与未绑定工作区仅告警不阻塞当前单', () => {
  const f = fixture();
  // #40 待验收但工作区已回收；#41 评审中备注不一致；#42 缺看板项；#33 未绑定 Issue 的工作区活动
  const reclaimed = row(40, 'in-review', 'Awaiting Acceptance');
  const staleNote = row(41, 'code-review', 'Code Review');
  const noBoard = row(42, 'ready', 'Ready');
  noBoard.projectItems.nodes = [];
  f.rows.push(reclaimed, staleNote, noBoard);
  f.trees.push({ ...tree(41), workspaceStatus: 'in-review', comment: '旧备注' });
  f.trees.push({ ...tree(33), linkedIssue: null, displayName: 'home-33', workspaceStatus: 'in-progress' });
  f.pool.push({ workspace: 'repo::work-33', dispatchId: 'ctx_unbound', taskId: 'task_unbound',
    state: 'ready', liveness: 'live', terminalState: 'active' });

  const auditOut = f.run('audit');
  assert.match(auditOut, /三处状态一致/);
  assert.match(auditOut, /告警：/);
  assert.match(auditOut, /#40/);
  assert.match(auditOut, /#41/);
  assert.match(auditOut, /#42/);
  assert.match(auditOut, /未绑定 Issue/);

  f.deliver();
  assert.match(f.run('deliver'), /核对通过[\s\S]*告警：/);
  f.approve();
  assert.match(f.run('merge'), /核对通过[\s\S]*告警：/);

  // 当前单 #7 自身备注不一致或看板不一致时仍阻塞并给修复提示
  f.trees[0].comment = '错误备注';
  assert.throws(() => f.run('merge'), /#7 工作区备注阶段或版本不一致；下一步：/);
});

test('#48 现场5：Run 绑定会话自动剔除 ORCA_AGENT_SESSION_ID 查询全量，仍受限时输出清晰修复提示', t => {
  const dir = mkdtempSync(path.join(tmpdir(), 'miyoo-run-env-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const f = fixture();
  const replies = {};
  workflow(['audit', '7'], (bin, args) => {
    const value = f.read(bin, args);
    replies[JSON.stringify([bin, ...args])] = value;
    return value;
  }, f.owner);

  writeFileSync(path.join(dir, 'orca'), '#!' + process.execPath + '\n' +
    'if (process.argv.includes("worker-list") && !process.argv.includes("--run") && process.env.ORCA_AGENT_SESSION_ID) {\n' +
    '  process.stdout.write(JSON.stringify({ ok: true, result: { scope: { source: "bound" }, workers: [] } }));\n' +
    '  process.exit(0);\n' +
    '}\n' +
    'const map = ' + JSON.stringify(replies) + ';\n' +
    'const value = map[JSON.stringify(["orca", ...process.argv.slice(2)])];\n' +
    'if (value === undefined) process.exit(99);\n' +
    'process.stdout.write(value);\n', { mode: 0o700 });
  for (const bin of ['gh', 'git']) {
    writeFileSync(path.join(dir, bin), '#!' + process.execPath + '\n' +
      'const map = ' + JSON.stringify(replies) + ';\n' +
      'const value = map[JSON.stringify(["' + bin + '", ...process.argv.slice(2)])];\n' +
      'if (value === undefined) process.exit(99);\n' +
      'process.stdout.write(value);\n', { mode: 0o700 });
  }
  const res = spawnSync(process.execPath, ['scripts/workflow.mjs', 'audit', '7'], {
    cwd: new URL('../', import.meta.url), encoding: 'utf8',
    env: { PATH: dir, ORCA_AGENT_SESSION_ID: 'session_bound_to_run' },
  });
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /#7 三处状态一致/);

  // 当模拟或远端环境仍然返回非 all scope 时，报错含 Run、明确提示及 env -u 用法
  f.scope = 'bound';
  assert.throws(() => f.run('audit'), /Worker 查询受当前 Run 限制.*下一步：.*env -u ORCA_AGENT_SESSION_ID/);
});

test('#48 现场6与现场7：分支任一提交含 Refs 即可、未释放 reclaimable 空闲可放行、每条拒绝含下一步修法', t => {
  // 6a: 分支首提交含 Refs #7、最新提交不含 Refs #7 仍放行；全部分支提交均缺 Refs #7 时给出精确补救命令
  const sample = gitFixture(t);
  const { f, git, write } = sample;
  write('tracked', 'second commit without refs');
  git('commit', '-qam', 'style: 整理格式');
  const latestHead = git('rev-parse', 'HEAD');
  f.trees[0].head = f.trees[0].git.head = latestHead;
  const origRead = f.read;
  f.read = (bin, args) => {
    const out = origRead(bin, args);
    return bin === 'git' && ['for-each-ref', 'ls-remote'].includes(args[0]) ? out.replaceAll(sample.head, latestHead) : out;
  };
  f.deliver();
  assert.match(f.run('deliver'), /核对通过/);
  f.approve();
  assert.match(f.run('merge'), /核对通过/);

  // 全分支无 Refs #7 时报错给出精确 git commit --allow-empty 命令
  const noRef = gitFixture(t);
  noRef.git('commit', '--amend', '-qm', '忘了写引用');
  const noRefHead = noRef.git('rev-parse', 'HEAD');
  noRef.f.trees[0].head = noRef.f.trees[0].git.head = noRefHead;
  const noRefOrig = noRef.f.read;
  noRef.f.read = (bin, args) => {
    const out = noRefOrig(bin, args);
    return bin === 'git' && ['for-each-ref', 'ls-remote'].includes(args[0]) ? out.replaceAll(noRef.head, noRefHead) : out;
  };
  noRef.f.record('deliver');
  assert.throws(() => noRef.f.run('deliver'), /提交引用不符.*git commit --allow-empty -m "chore: 补充引用 Refs #7" && git push/);

  // 6b: Worker 跑完但处于 reclaimable 且会话状态 done 时放行；仍未结束时报错含派工 ID 与 worker-release 命令
  const idle = fixture();
  const chat = retained(idle);
  idle.pool.forEach(w => { w.terminalState = 'reclaimable'; });
  const idleRead = idle.read;
  idle.read = (bin, args) => {
    const raw = idleRead(bin, args);
    if (bin !== 'orca' || args[1] !== 'worker-show') return raw;
    const data = JSON.parse(raw);
    Object.assign(data.result.terminalResource, {
      ownershipState: 'reclaimable', releaseState: 'not_requested', retainedReason: null, autoReleaseAt: '2026-12-10T11:00:00Z',
    });
    Object.assign(data.result.projection.resource, {
      state: 'reclaimable', terminalState: 'reclaimable', releaseState: 'not_requested',
    });
    return JSON.stringify(data);
  };
  assert.match(idle.run('audit'), /活跃派工 0/);
  idle.deliver();
  assert.match(idle.run('deliver'), /核对通过/);
  chat.state = 'working';
  assert.throws(() => idle.run('deliver'), /未退出派工：ctx_c, ctx_a.*下一步：.*orca orchestration worker-release --dispatch ctx_c/);

  // 7: 常见拒绝信息均以具体「下一步」修复指引结尾
  const errSamples = [
    () => workflow(['claim', '7'], f.read, f.owner),
    () => workflow(['claim', '7', '--run', 'r'], f.read, () => 'other'),
    () => workflow(['review', '7', '--run', 'r'], f.read, f.owner),
    () => { const x = fixture(); return x.run('merge'); },
  ];
  for (const fn of errSamples) {
    assert.throws(fn, /下一步：/);
  }
});

test('#48 补充验证：运行中评审可补登、错补登与未知派工防卡死、及三项反例边界', t => {
  // (b) 评审派工仍在运行（live=true，completedAt=null，result=null）且首行格式错时，仓主按 dispatch+role+reason 补登后 code-review 可通过
  const liveSample = gitFixture(t);
  const { f } = liveSample;
  f.plan();
  f.specs.ctx_b = '背景说明\n' + f.specs.ctx_b.split('\n').find(l => l.startsWith('miyoo-review ')) + '\n请独立评审本轮改动';
  f.pool.unshift({ ...worker('ctx_b'), state: 'ready', liveness: 'live', terminalState: 'active' });
  const liveOrig = f.read;
  f.read = (bin, args) => {
    const raw = liveOrig(bin, args);
    if (bin !== 'orca') return raw;
    if (args[1] === 'worker-show' && args[args.indexOf('--dispatch') + 1] === 'ctx_b') {
      const data = JSON.parse(raw);
      data.result.worker.state = 'ready';
      data.result.worker.stage = 'input_accepted';
      data.result.dispatch.status = 'dispatched';
      data.result.dispatch.completedAt = null;
      return JSON.stringify(data);
    }
    if (args[1] === 'task-list') {
      const data = JSON.parse(raw);
      const taskB = data.result.tasks.find(item => item.id === 'task_b');
      if (taskB) {
        taskB.status = 'dispatched';
        taskB.result = null;
      }
      return JSON.stringify(data);
    }
    return raw;
  };
  let liveTpl;
  assert.throws(() => f.run('code-review'), e => {
    liveTpl = JSON.parse(e.message.split('\nmiyoo-workflow ')[1]);
    return liveTpl.action === 'role' && liveTpl.dispatch === 'ctx_b';
  });
  const liveRole = comment({ ...liveTpl, role: 'review', reason: '运行中补登独立评审角色' }, 105);
  liveRole.created_at = liveRole.updated_at = '2026-12-10T10:01:15Z';
  f.comments.push(liveRole);
  assert.match(f.run('code-review'), /核对通过/);

  // (c) 补登写错或指向未知派工时，报错包含「删除该评论或换新提交后重试」及具体评论 ID / 删除或新提交命令
  const badSample = gitFixture(t);
  badSample.f.specs.ctx_a = '缺少角色标记的任务书';
  let badTpl;
  assert.throws(() => badSample.f.run('deliver'), e => {
    badTpl = JSON.parse(e.message.split('\nmiyoo-workflow ')[1]);
    return badTpl.action === 'role' && badTpl.dispatch === 'ctx_a';
  });
  const wrongSup = comment({ ...badTpl, role: 'invalid_role', reason: '错填角色' }, 77);
  wrongSup.created_at = wrongSup.updated_at = '2026-12-10T10:00:02Z';
  badSample.f.extra = [wrongSup];
  assert.throws(() => badSample.f.run('deliver'),
    /删除该评论或换新提交后重试.*77.*gh api -X DELETE repos\/zhoujieh\/miyoo-canvas\/issues\/comments\/77.*git commit --allow-empty/);
  const straySup = comment({ ...badTpl, dispatch: 'ctx_typo', role: 'implement', reason: '手误写错派工' }, 88);
  straySup.created_at = straySup.updated_at = '2026-12-10T10:00:02Z';
  badSample.f.extra = [straySup];
  assert.throws(() => badSample.f.run('deliver'),
    /未知派工 ctx_typo.*删除该评论或换新提交后重试.*gh api -X DELETE repos\/zhoujieh\/miyoo-canvas\/issues\/comments\/88.*git commit --allow-empty/);

  // 反例1：已声明角色被补登覆盖被拒，且给出删评或换新提交修复命令
  const declaredSample = gitFixture(t);
  const overrideEntry = comment({ ...badTpl, role: 'review', reason: '试图覆盖已声明的 implement' }, 66);
  overrideEntry.created_at = overrideEntry.updated_at = '2026-12-10T10:00:02Z';
  declaredSample.f.extra = [overrideEntry];
  assert.throws(() => declaredSample.f.run('deliver'),
    /已声明职责，不得补证覆盖.*下一步：删除该评论或换新提交后重试.*gh api -X DELETE repos\/zhoujieh\/miyoo-canvas\/issues\/comments\/66/);

  // 反例2：同号未绑定工作区仍阻塞当前单
  const sameUnbound = fixture();
  sameUnbound.trees = [{ ...tree(7), linkedIssue: null }];
  assert.throws(() => sameUnbound.run('audit'), /同编号工作区绑定不符；下一步：/);
  sameUnbound.trees = [tree(7), { ...tree(7), id: 'repo::work-7-dup', path: 'work-7-dup',
    linkedIssue: null, displayName: 'issue-7-副本', branch: 'refs/heads/issue-7-副本' }];
  assert.throws(() => sameUnbound.run('audit'), /同编号工作区绑定不符；下一步：/);

  // 反例3：他单未绑定工作区与无法定位执行者均计入占席（满员时阻塞认领/超席，未满时仅告警不阻塞当前单）
  const seatCap = fixture();
  seatCap.trees = [{ ...tree(33), linkedIssue: null, displayName: 'home-33', workspaceStatus: 'in-progress' }];
  seatCap.pool = [{ workspace: 'repo::work-33', dispatchId: 'ctx_unbound', taskId: 'task_unbound',
    state: 'ready', liveness: 'live', terminalState: 'active' }];
  seatCap.rows = [row(7, 'ready', 'Ready'), row(1), row(2), row(3)];
  const warnAudit = seatCap.run('audit');
  assert.match(warnAudit, /三处状态一致/);
  assert.match(warnAudit, /告警：[\s\S]*未绑定 Issue/);
  seatCap.record('claim');
  assert.throws(() => seatCap.run('claim'), /无可用席位；下一步：/);
  seatCap.rows.push(row(4));
  assert.throws(() => seatCap.run('audit'), /执行超出四席；下一步：/);

  const unlocatedCap = fixture();
  unlocatedCap.trees = [];
  unlocatedCap.pool = [{ workspace: null, dispatchId: 'ctx_ghost', taskId: 'task_ghost',
    state: 'ready', liveness: 'live', terminalState: 'active' }];
  unlocatedCap.rows = [row(7, 'ready', 'Ready'), row(1), row(2), row(3)];
  assert.match(unlocatedCap.run('audit'), /告警：[\s\S]*无法定位的执行者/);
  unlocatedCap.record('claim');
  assert.throws(() => unlocatedCap.run('claim'), /无可用席位；下一步：/);
  unlocatedCap.rows.push(row(4));
  assert.throws(() => unlocatedCap.run('audit'), /执行超出四席；下一步：/);
});

test('#64 单条格式错误的 miyoo-role 标记可走 action=role 补登通过，多条冲突仍拒绝', t => {
  for (const spec of ['miyoo-role: implement\n实现功能', '选用：antigravity\nmiyoo-role: implement\n实现功能']) {
    const sample = gitFixture(t);
    const { f } = sample;
    f.specs.ctx_a = spec;

    // 1. 未补登时不再被 line 806 硬拒绝，而是进入 classifyRole 给出 action=role 补登模板提示
    let template;
    assert.throws(() => f.run('deliver'), e => {
      assert.match(e.message, /缺失或首行格式不符/);
      template = JSON.parse(e.message.split('\nmiyoo-workflow ')[1]);
      return template.action === 'role' && template.dispatch === 'ctx_a' && template.role === 'implement';
    });

    const backReg = (fields, overrides = {}) => {
      const entry = { ...comment({ ...template, ...fields }, 1), ...overrides };
      entry.created_at = entry.updated_at = '2026-12-10T10:00:02Z';
      return entry;
    };

    // 存在代码提交时不能补登为只读角色
    f.extra = [backReg({ role: 'review', reason: '试图将格式错误的实现派工补登为只读' })];
    assert.throws(() => f.run('deliver'), /不能补登为只读角色/);

    // 2. 补登有效 action=role (implement) 后通过 deliver -> approve -> merge 校验
    f.extra = [backReg({ role: 'implement', reason: '任务书 miyoo-role 误加冒号，核实为实现派工' })];
    assert.deepEqual(f.record('deliver').implementations, ['ctx_a']);
    const deliverEntry = f.comments.pop();
    deliverEntry.id = 10;
    deliverEntry.created_at = deliverEntry.updated_at = '2026-12-10T10:00:05Z';
    f.extra.push(deliverEntry);
    assert.match(f.run('deliver'), /核对通过/);
    f.approve();
    assert.match(f.run('merge'), /核对通过/);
  }

  // 3. 多条冲突 miyoo-role 行仍被拒绝（即使其中一条或全部格式有误）
  for (const conflictSpec of [
    'miyoo-role: implement\nmiyoo-role review',
    'miyoo-role: implement\nmiyoo-role: review',
  ]) {
    const conflict = gitFixture(t);
    conflict.f.specs.ctx_a = conflictSpec;
    assert.throws(() => conflict.f.run('deliver'), /标记冲突/);
  }
});

test('worker-stop 中断的实现派工被后续成功实现覆盖后允许交付与合入，未覆盖或同代理评审仍拒绝', t => {
  const makeStoppedScenario = ({ pool, times }) => {
    const { f } = gitFixture(t);
    f.agents.ctx_stop = 'antigravity';
    f.pool = pool;
    f.times = times;
    const origRead = f.read;
    f.read = (bin, args) => {
      const raw = origRead(bin, args);
      if (bin === 'orca' && args[1] === 'task-list') {
        const parsed = JSON.parse(raw);
        for (const task of parsed.result.tasks) {
          if (task.id === 'task_stop') {
            task.status = 'blocked';
            task.result = null;
          }
        }
        return JSON.stringify(parsed);
      }
      if (bin === 'orca' && args[1] === 'worker-show' && args[args.indexOf('--dispatch') + 1] === 'ctx_stop') {
        const parsed = JSON.parse(raw);
        parsed.result.dispatch.status = 'failed';
        parsed.result.worker.state = 'stopped';
        return JSON.stringify(parsed);
      }
      return raw;
    };
    return f;
  };

  // 1. 仅存在 stopped 实现派工（无后续成功实现覆盖）仍被拒绝
  const uncovered = makeStoppedScenario({
    pool: [{ ...worker('ctx_stop'), state: 'stopped' }],
    times: { ctx_stop: ['2026-12-10 09:00:00', '2026-12-10T09:30:00Z'] },
  });
  assert.throws(() => uncovered.run('deliver'), /存在未成功结束的实现派工/);

  // 2. stopped 实现派工晚于唯一成功实现（未被后续成功实现覆盖）仍被拒绝
  const lateStop = makeStoppedScenario({
    pool: [{ ...worker('ctx_stop'), state: 'stopped' }, worker('ctx_a')],
    times: {
      ctx_a: ['2026-12-10 09:00:00', '2026-12-10T09:30:00Z'],
      ctx_stop: ['2026-12-10 09:35:00', '2026-12-10T09:40:00Z'],
    },
  });
  assert.throws(() => lateStop.run('deliver'), /存在未成功结束的实现派工/);

  // 3. stopped 实现派工之后已有同工作区成功实现覆盖 -> 放行 deliver / review / merge，且仍禁止与 stopped 实现同代理的评审
  const covered = makeStoppedScenario({
    pool: [worker('ctx_a'), { ...worker('ctx_stop'), state: 'stopped' }],
    times: {
      ctx_stop: ['2026-12-10 09:00:00', '2026-12-10T09:30:00Z'],
      ctx_a: ['2026-12-10 09:35:00', '2026-12-10T10:00:00Z'],
    },
  });
  assert.deepEqual(covered.record('deliver').implementations, ['ctx_a', 'ctx_stop']);
  const deliverEntry = covered.comments.pop();
  deliverEntry.id = 10;
  deliverEntry.created_at = deliverEntry.updated_at = '2026-12-10T10:00:05Z';
  covered.extra.push(deliverEntry);
  assert.match(covered.run('deliver'), /核对通过/);
  covered.record('review', { passedTests: 25 }, '--agent', 'antigravity');
  assert.throws(() => covered.run('review', '--agent', 'antigravity'), /评审不独立/);
  covered.comments.pop();
  covered.approve();
  assert.match(covered.run('merge'), /核对通过/);
});

