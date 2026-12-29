import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { workflow } from './workflow.mjs';
import { base, changeReport, comment, delayedImplementation, failedReview, fixture, migrationFixture, retained, row, sha, sharedFixture, tree, worker } from './workflow-test-helpers.mjs';

test('跨页复用的已结聊天空闲时零占用，保留两份角色、原始 liveness 并在一次快照内复用查询', () => {
  const f = fixture(), chat = retained(f);
  assert.match(f.run('audit'), /活跃派工 0/);
  assert.deepEqual(f.record('deliver').implementations, ['ctx_c', 'ctx_a']);
  chat.calls.length = 0;
  assert.match(f.run('deliver'), /核对通过/);
  assert.equal(new Set(chat.calls).size, chat.calls.length);
  for (const [name, count] of [['worker-show', 2], ['task-list', 1], ['agent show', 1], ['worker-list', 2]]) {
    assert.equal(chat.calls.filter(c => c.includes(name)).length, count, name);
  }
  assert.ok(f.pool.every(w => w.liveness === 'live'));
  chat.state = 'working';
  assert.throws(() => f.run('resume'), /已有执行者/);
  chat.resume();
  assert.match(f.run('audit'), /活跃派工 1，未匹配派工的活动会话 0/);
  assert.throws(() => f.run('review', '--agent', 'claude'), /已有执行者/);
  chat.state = 'done';
  assert.throws(() => f.run('retry'), /已有执行者/);
});

test('只读评审在途只算一笔，历史实现未丢失；交付、核准、预览转待验、退回和返工不能绕过重新工作', () => {
  const f = fixture(), chat = retained(f);
  f.plan();
  f.pool.unshift({ ...worker('ctx_b'), state: 'ready', liveness: 'live', terminalState: 'active' });
  assert.match(f.run('audit'), /活跃派工 1/);
  assert.throws(() => f.run('resume'), /已有执行者/);
  f.pool[0] = worker('ctx_b');
  f.seal();
  assert.match(f.run('code-review'), /核对通过/);
  f.phase('code-review', 'Code Review', '代码评审中');
  f.record('merge');
  assert.match(f.run('merge'), /核对通过/);
  chat.state = 'working';
  assert.throws(() => f.run('merge'), /已有执行者/);
  chat.state = 'done';
  f.main = sha;
  f.record('in-review');
  assert.match(f.run('in-review'), /核对通过/);
  chat.state = 'working';
  assert.throws(() => f.run('in-review'), /已有执行者/);
  chat.state = 'done';
  f.phase('in-review', 'Awaiting Acceptance', '待阿杰验收');
  assert.match(f.run('audit'), /活跃派工 0/);
  f.record('rework');
  assert.match(f.run('rework'), /核对通过/);
  chat.state = 'working';
  assert.throws(() => f.run('rework'), /停手|执行者/);
  chat.state = 'done';
  f.phase('in-progress', 'In Progress', '');
  f.runId = 'retry-after';
  f.owner = () => 'retry-after';
  f.record('retry', { retries: 1 });
  assert.match(f.run('retry'), /核对通过/);
  chat.state = 'working';
  assert.throws(() => f.run('retry'), /已有执行者/);
});

test('关闭单的确证空闲聊天不阻塞开放单，重新工作则拒绝，单独手动开启的新聊天也会阻止派工', () => {
  const f = fixture();
  f.pool = [worker('ctx_d')];
  f.trees.push({ ...tree(8), workspaceStatus: 'completed' });
  const old = retained(f, 8);
  assert.match(f.run('audit'), /活跃派工 0/);
  old.state = 'working';
  assert.throws(() => f.run('audit'), /未绑定开放/);
  const g = fixture(), chat = retained(g);
  chat.manual.push({ hostId: 'local', kind: 'chat', state: 'working', orcaSessionId: 'different', worktreeId: tree(7).id });
  assert.match(g.run('audit'), /未匹配派工的活动会话 1/);
  assert.throws(() => g.run('review', '--agent', 'claude'), /已有执行者/);
});

test('空闲豁免要求完整且相互一致的派工、会话、任务及终端证据', () => {
  for (const mutate of [
    x => { delete x.terminalResource.endpointIncarnation; },
    x => { x.terminalResource.endpointId = x.dispatch.id; },
    x => { x.terminalResource.terminalHandle = 'unrelated'; },
    x => { x.terminalResource.ownerDispatchId = 'other'; },
    x => { x.terminalResource.retainedReason = 'keep_open'; },
    x => { x.terminalResource.releaseState = 'pending'; },
    x => { x.terminalResource.releaseRequestedAt = 'pending'; },
    x => { x.terminalResource.worktreeId = 'other'; },
    x => { x.dispatch.processIncarnation = 'ordinary'; },
    x => { x.dispatch.assigneeHandle = 'other'; },
    x => { x.dispatch.taskId = 'wrong'; },
    x => { x.dispatch.status = 'dispatched'; },
    x => { x.projection.stage.activity = 'working'; },
    x => { x.projection.stage.activity = 'unknown'; },
    x => { x.projection.stage.detail = 'input_accepted'; },
    x => { x.projection.resource.terminalState = 'release_unknown'; },
    x => { x.worker.residualResources = ['background']; },
    x => { x.worker.worktreeId = 'other'; },
    x => { x.terminal = { pid: 1234 }; },
    x => { x.observation.exactWorker = false; },
  ]) {
    const f = fixture(), chat = retained(f);
    chat.change = (sub, value) => { if (sub === 'worker-show') mutate(value); };
    assert.throws(() => f.run('resume'), /执行者/, String(mutate));
  }
  for (const mutate of [
    x => { x.orcaSessionId = 'different'; },
    x => { x.kind = 'terminal'; },
    x => { x.places[0].kind = 'terminal'; },
    x => { x.places[0].worktreeId = 'other'; },
    x => { x.places[0].state = 'unknown'; },
    x => { x.places[0].state = 'working'; },
    x => { x.places[0].orcaSessionId = 'other'; },
    x => { x.places.push(x.places[0]); },
    x => { x.places = []; },
  ]) {
    const f = fixture(), chat = retained(f);
    chat.change = (sub, value) => { if (sub === 'show') mutate(value); };
    assert.throws(() => f.run('resume'), /执行者/, String(mutate));
  }
  for (const state of ['blocked', 'waiting', 'unknown', 'working']) {
    const f = fixture(), chat = retained(f);
    chat.state = state;
    assert.throws(() => f.run('deliver'), /执行者/);
  }
  for (const mutate of [
    t => { t.status = 'dispatched'; }, t => { t.result = null; }, t => { t.run_id = 'other'; },
    t => { t.completed_at = null; }, t => { t.result = t.result.replace('succeeded', 'failed'); },
  ]) {
    const f = fixture(), chat = retained(f);
    chat.change = (sub, value) => { if (sub === 'task-list') mutate(value.tasks[0]); };
    assert.throws(() => f.run('resume'), /执行者/);
  }
  for (const state of ['active', 'release_pending', 'release_unknown']) {
    const f = fixture();
    retained(f);
    f.pool[0].terminalState = state;
    assert.throws(() => f.run('resume'), /执行者/);
  }
});

test('三条在途加一条等待用户，只有停手的保留聊天释放第四席', () => {
  const f = fixture();
  f.pool = [];
  f.trees = [tree(4)];
  f.rows = [row(7, 'ready', 'Ready'), row(1), row(2), row(3), row(4)];
  f.rows.at(-1).labels.nodes.push({ name: 'blocked' });
  const chat = retained(f, 4);
  f.pause = [comment({ action: 'pause', sha, after: 'ctx_c', waitingForUser: true, stopped: true })];
  f.record('claim');
  assert.match(f.run('claim'), /通过/);
  chat.state = 'working';
  assert.throws(() => f.run('claim'), /无可用席位/);
});

test('保留聊天的真实 CLI：空闲放行一次，重入或查询异常下游零动作', t => {
  const dir = mkdtempSync(path.join(tmpdir(), 'miyoo-retained-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(path.join(dir, 'miyoo-dispatch.lock'));
  writeFileSync(path.join(dir, 'miyoo-dispatch.lock/owner'), 'r\n');
  const f = fixture(), chat = retained(f);
  f.record('resume');
  for (const state of ['done', 'working', 'query-error']) {
    chat.state = state === 'working' ? 'working' : 'done';
    const replies = {};
    try {
      workflow(['resume', '7', '--run', 'r'], (bin, args) => {
        const value = args[0] === 'rev-parse' ? dir : f.read(bin, args);
        if (state !== 'query-error' || args[1] !== 'show') replies[JSON.stringify([bin, ...args])] = value;
        return value;
      }, f.owner);
    } catch (err) { assert.match(err.message, /执行者/); }
    for (const bin of ['orca', 'gh', 'git']) {
      writeFileSync(path.join(dir, bin), '#!' + process.execPath + '\nconst map=' + JSON.stringify(replies) +
        ';const value=map[JSON.stringify(["' + bin + '",...process.argv.slice(2)])];' +
        'if(value===undefined)process.exit(99);process.stdout.write(value);\n', { mode: 0o700 });
    }
    const result = spawnSync('/bin/sh', ['-c', '"$1" scripts/workflow.mjs resume 7 --run r && echo downstream', 'test', process.execPath],
      { cwd: new URL('../', import.meta.url), encoding: 'utf8', env: { PATH: dir } });
    assert.equal(result.status, state === 'done' ? 0 : 1, result.stderr);
    assert.equal(result.stdout.split('\n').filter(line => line === 'downstream').length, state === 'done' ? 1 : 0);
    if (state !== 'done') assert.match(result.stderr, state === 'working' ? /执行者/ : /查询失败/);
  }
});


test('参照只读资料改脚本即参与实现，文件回执为空且后人统一提交也排除其 Agent', () => {
  for (const files of [[], ['scripts/preview.mjs']]) {
    const f = delayedImplementation(files);
    f.deliver();
    const data = JSON.parse(f.extra[0].body.slice(15));
    assert.deepEqual(data.implementations, ['ctx_c', 'ctx_a']);
    f.record('review', { passedTests: 25 }, '--agent', 'claude');
    assert.throws(() => f.run('review', '--agent', 'claude'), /不独立/);
    const g = delayedImplementation(files);
    g.agents.ctx_c = 'antigravity';
    g.approve();
    assert.match(g.run('merge'), /核对通过/);
    const h = delayedImplementation(files);
    h.specs.ctx_c = '参照只读评审记录，核对结果并交接。';
    if (!files.length) assert.throws(() => h.run('deliver'), /角色证据不足/);
    else assert.throws(() => h.run('deliver'), /待核实/);
  }
});

test('评审报告中的已修复是观察结论；同期提交或文件写入仍与只读角色冲突', () => {
  const f = fixture();
  f.taskOverrides = tasks => {
    const task = tasks.find(t => t.id === 'task_b');
    if (task) task.result = JSON.stringify({ ...JSON.parse(task.result),
      body: '经查，已修复上轮问题。复核证据保存在临时目录，未写入原区。' });
  };
  f.approve();
  assert.match(f.run('merge'), /核对通过/);
  f.files.ctx_b = ['scripts/preview.mjs'];
  assert.throws(() => f.run('merge'), /角色证据冲突/);
  f.files.ctx_b = [];
  f.commits = sha + ' ' + Date.parse('2026-12-10T10:01:15Z') / 1000;
  assert.throws(() => f.run('merge'), /角色证据冲突/);
});


test('失败只读旧回执保留在历史，只有退出且后续成功返修才可重新交付、送审和独立核准', () => {
  for (const reported of [false, true]) {
    const f = failedReview({ reported });
    f.record('retry', { retries: 1 });
    assert.match(f.run('retry'), /核对通过/);
    assert.throws(() => f.run('deliver'), /成功返修/);
    f.pool.unshift(worker('ctx_c'));
    f.runId = 'new-round';
    f.owner = () => 'new-round';
    const retry = f.comments.pop();
    retry.created_at = retry.updated_at = '2026-12-10T09:26:00Z';
    f.extra.push(retry);
    f.deliver();
    f.approve();
    assert.deepEqual(JSON.parse(f.extra[1].body.slice(15)).implementations, ['ctx_c', 'ctx_a']);
    assert.match(f.run('merge'), /核对通过/);
    f.pool.splice(2, 1);
    assert.throws(() => f.run('merge'), /记录/);
  }
});

test('失败历史仍活跃、未释放、错派工、写入或无法核实后续实现时拒绝', () => {
  for (const mutate of [
    f => { f.pool[1].liveness = 'live'; },
    f => { f.pool[1].liveness = 'unverifiable'; },
    f => { f.pool[1].terminalState = 'release_unknown'; },
    f => { f.pool[1].terminalState = null; },
    f => { f.pool[1].terminal = 'other'; },
    f => { f.specs.ctx_d = 'miyoo-role implement\n实现功能'; },
    f => { f.specs.ctx_d = '核对情况'; },
    f => { f.files.ctx_d = ['scripts/changed.mjs']; },
    f => { f.commits = sha + ' ' + Date.parse('2026-12-10T09:20:00Z') / 1000; },
    f => { f.times.ctx_c[0] = '2026-12-10 09:18:00'; },
    f => { f.failChange = x => { x.worker.worktreeId = 'repo::other'; }; },
    f => { f.failChange = x => { x.worker.agentTerminalHandle = 'other'; }; },
    f => { f.failChange = x => { x.terminalResource.worktreeId = 'other'; }; },
    f => { f.failChange = x => { x.projection.liveness.verdict = 'live'; }; },
    f => { f.failChange = x => { x.projection.stage.activity = 'working'; }; },
    f => { f.failChange = x => { x.terminalResource.releaseState = 'pending'; }; },
    f => { f.failChange = x => { x.worker.residualResources = ['server']; }; },
    f => { f.failChange = x => { x.dispatch.taskId = 'task_other'; }; },
  ]) {
    const f = failedReview({ reported: true });
    f.pool.unshift(worker('ctx_c'));
    mutate(f);
    assert.throws(() => f.run('deliver'), /执行者|失败|冲突|缺失|回执|归属/, String(mutate));
  }
});

test('依据旧资料的写指令不会被验证动作掩盖，先后顺序与文件清单无关', () => {
  for (const text of [
    '根据上一轮的只读评审结论，调整脚本并验证输出，保留改动交给下一位统一提交。',
    '根据只读核验记录，调整脚本并验证输出，保留改动交给下一位统一提交。',
    '验证输出后修改脚本，参考先前只读审查的建议。',
    '按之前的只读复核，先检查再调整工作流脚本，由负责人提交。',
    '核对结果，把工作流脚本调整好，改动留给下一位提交。',
    '不需要提交，只修改 scripts/workflow.mjs 并检查结果。',
  ]) {
    for (const files of [[], ['scripts/preview.mjs']]) {
      const f = delayedImplementation(files);
      f.specs.ctx_c = 'miyoo-role implement\n' + text;
      f.deliver();
      assert.deepEqual(JSON.parse(f.extra[0].body.slice(15)).implementations, ['ctx_c', 'ctx_a'], text);
      f.record('review', { passedTests: 25 }, '--agent', 'claude');
      assert.throws(() => f.run('review', '--agent', 'claude'), /不独立/, text);
      const g = delayedImplementation(files);
      g.specs.ctx_c = 'miyoo-role implement\n' + text;
      g.agents.ctx_c = 'antigravity';
      g.approve();
      assert.match(g.run('merge'), /核对通过/);

      // 让同类型的假通过回执和全部证据完全匹配，必须在合入点独立拒绝。
      g.agents.ctx_c = 'claude';
      g.extra[0] = f.extra[0];
      const plan = g.comments[0];
      plan.body = f.comments[0].body;
      g.comments.pop();
      g.events = [];
      g.seal();
      g.record('merge');
      const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 20);
      g.verdicts[0].subject = 'MiYoo #7 评审通过 ' +
        hash([7, tree(7).id, plan.id, Date.parse(plan.created_at), hash(plan.body)]);
      assert.throws(() => g.run('merge'), /不独立/, text);
    }
  }
});

test('无角色和无同期文件证据的历史记录保持待核实，不能凭标题或原文补为只读', () => {
  for (const text of ['请改脚本', '不调整脚本', '只读评审', 'Read only', '仅验证']) {
    const f = delayedImplementation([]);
    f.specs.ctx_c = text;
    assert.throws(() => f.run('deliver'), /待核实/);
  }
});


test('候选状态、明确否定和转述不算本人写入，正常及失败只读回执都须保留结构化证据', () => {
  for (const body of [
    '经查，已修复上轮问题。复核证据保存在临时目录，未写入原区。',
    '我没有修改脚本，也未提交代码。',
    '我没改过脚本，核对了候选提交。',
    '实现者说：“我已经修改了脚本，待统一提交。”我只做了核对。',
    '我确认实现者已修改脚本，检查通过。',
    '本次修改不是我完成的，我只审查了代码。',
    '我未修改或提交任何代码。',
    '并非我修改脚本，原作者已经修复。',
    '下文引用了“我已经修改了脚本”。',
  ]) {
    const f = fixture();
    changeReport(f, 'task_b', body);
    f.approve();
    assert.match(f.run('merge'), /核对通过/, body);
    const g = failedReview({ reported: true });
    g.pool.unshift(worker('ctx_c'));
    changeReport(g, 'task_d', body);
    g.record('deliver');
    assert.match(g.run('deliver'), /核对通过/, body);
  }
});

test('只读缺证时各种语言的说法都不能放行，证据齐全时仅换报告不改变核准', () => {
  for (const body of [
    '我检查完成后对脚本做了修改。', '我未修改', 'Read only', 'I edited the script.', '変更なし',
    '我已经修改了脚本，供下一位执行者统一提交。',
    '我已经修改了脚本，工作区改动由后续实施者提交。',
    '脚本是我改的，尚未推送。',
    '修改脚本的是我。',
    '调整代码的人是本人。',
    '调整由本人完成，其他人负责提交。',
    '本人核对后修改了代码。',
    '我已对候选脚本做了调整。',
    '我是实现者，测试后已经写入文件。',
    '我先验证输出，随后调整了脚本。',
    '我没有提交，但已修改脚本。',
    '经查，已修复。另一个问题我已经在工作区处理并写入文件。',
    '实现者说：“我已经改过了。”我又改了脚本。',
  ]) {
    const f = fixture();
    f.approve();
    changeReport(f, 'task_b', body);
    assert.match(f.run('merge'), /核对通过/, body);
    f.events = [];
    assert.throws(() => f.run('merge'), /待核实/, body);
    const g = failedReview({ reported: true });
    g.pool.unshift(worker('ctx_c'));
    changeReport(g, 'task_d', body);
    g.record('deliver');
    assert.match(g.run('deliver'), /核对通过/, body);
    g.events = [];
    assert.throws(() => g.run('deliver'), /待核实/, body);
  }
});

test('失败评审退出证明的投影、资源及完整列表逐字段校验，缺失和矛盾均拒绝', () => {
  for (const [side, names] of [
    ['show', ['dispatch.id', 'dispatch.taskId', 'dispatch.task_id', 'dispatch.runId', 'dispatch.assigneeHandle',
      'dispatch.processIncarnation', 'dispatch.hostScope.hostId', 'worker.agentTerminalHandle', 'worker.worktreeId',
      'worker.startOptions.resolvedWorktreeId', 'worker.dispatchId', 'worker.stage', 'worker.residualResources']],
    ['list', ['taskId', 'runId', 'dispatchId', 'agentTerminalHandle', 'terminalState', 'workerState', 'dispatchStatus']],
    ...['show', 'list'].map(side => [side, [
      'projection.id', 'projection.dispatchId', 'projection.runId', 'projection.taskId', 'projection.workspace.id',
      'projection.host.id', 'projection.provider.id', 'projection.liveness.verdict', 'projection.stage.detail',
      'projection.stage.worker', 'projection.stage.dispatch', 'projection.outcome', 'projection.resource.id',
      'projection.resource.ownerDispatchId', 'projection.resource.releaseState', 'projection.resource.terminalState',
      ...['id', 'worktreeId', 'terminalHandle', 'ownerDispatchId', 'originDispatchId', 'endpointIncarnation',
        'endpointId', 'ownershipState', 'releaseState', 'releaseCompletedAt', 'releaseError', 'priorOwnerDispatchIds']
        .map(key => (side === 'show' ? 'terminalResource.' : 'resource.') + key),
    ]]),
  ]) {
    for (const name of names) for (const missing of [false, true]) {
      const f = failedReview({ reported: true });
      f.pool.unshift(worker('ctx_c'));
      f[side === 'show' ? 'failChange' : 'listChange'] = reply => {
        const parts = name.split('.');
        const field = parts.pop();
        const obj = parts.reduce((parent, key) => parent[key], reply);
        if (missing) delete obj[field];
        else obj[field] = 'other';
      };
      assert.throws(() => f.run('deliver'), /冲突|缺失|回执|归属|不符|重复/, side + ' ' + name + ' ' + missing);
    }
  }
});

test('失败评审完整列表分页按派工查找，错 Run、缺页和重复记录不放行', () => {
  for (const change of [
    (worker, page) => { page.scope.run = 'run_other'; },
    (worker, page) => { page.truncated = true; },
    (worker, page) => { page.workers.push(worker); },
    (worker, page) => { page.workers = []; },
  ]) {
    const f = failedReview();
    f.pool.unshift(worker('ctx_c'));
    f.listChange = change;
    assert.throws(() => f.run('deliver'), /Run|分页|重复|冲突/);
  }
});


test('任务书正文、标题和回报只改变措辞时，原机器字段和文件证据仍有效', () => {
  const f = fixture();
  f.approve();
  f.specs.ctx_b += '\n复测例句“我已经修改了脚本”。随后请执行“调整脚本并验证输出”。';
  f.taskOverrides = tasks => {
    const task = tasks[0];
    task.task_title = '无角色说明';
    task.result = JSON.stringify({ ...JSON.parse(task.result), subject: '改动完毕', body: '已修改。' });
  };
  assert.match(f.run('merge'), /核对通过/);
  f.files.ctx_b = ['scripts/preview.mjs'];
  assert.throws(() => f.run('merge'), /角色证据冲突/);
});

// 只有外部服务和远端跟踪回执用替身，文件内容、索引、历史和 HEAD 来自临时 Git。

test('无区暂停先对账再释放：3+2 可再领一单，4+2 不可领，5 真在途仍拒绝', () => {
  for (const count of [3, 4, 5]) {
    const f = sharedFixture(count);
    assert.throws(() => f.run('audit'), /执行超出四席[\s\S]*pause-shared/);
    assert.throws(() => workflow(['audit', '15'], f.read), /pause-shared/);
    assert.throws(() => f.run('claim'), /四席/);
    f.reconcile();
    if (count === 5) {
      assert.throws(() => f.run('audit'), /四席/);
      assert.throws(() => f.run('claim'), /四席/);
      continue;
    }
    assert.match(workflow(['audit', '15'], f.read), /已核实释放/);
    f.record('claim');
    if (count === 3) assert.match(f.run('claim'), /通过/);
    else assert.throws(() => f.run('claim'), /无可用席位/);
    assert.throws(() => workflow(['resume', '16', '--run', 'r'], f.read, f.owner), /缺少原工作区/);
  }
});

test('无区暂停不能靠标签、过期或被改记录释放，主区活动、重新派工、缺页和状态回改都阻止', () => {
  for (const mutate of [
    f => { f.pauses.get(15).user.login = 'other'; },
    f => { f.pauses.get(15).updated_at = new Date(f.now).toISOString(); },
    f => { f.pauses.delete(15); },
    f => { f.pauses.set(15, f.pauses.get(16)); },
    f => { f.lastEvent++; },
    f => { f.rows.at(-2).body += '改动'; },
    f => { f.rows.at(-2).labels.nodes.pop(); },
    f => { f.partial = true; },
    f => { f.shared = [{ hostId: 'local', worktreeId: 'repo::main', state: 'working', orcaSessionId: 'new', updatedAt: f.now }]; },
    f => { f.pool.push({ ...worker('ctx_other'), workspace: 'repo::main', state: 'ready', liveness: 'live' }); },
    f => { f.pool.push({ ...worker('ctx_new'), workspace: 'repo::main' }); },
    ...[{ claimSettled: false }, { released: false }, { stopped: false }, { reason: '' }, { resumeWhen: '' },
      { expiresAt: '2001-01-01T00:00:00Z' }].map(change => f => {
      const e = f.pauses.get(15);
      e.body = 'miyoo-workflow ' + JSON.stringify({ ...JSON.parse(e.body.slice(15)), ...change });
    }),
  ]) {
    const f = sharedFixture();
    f.reconcile();
    f.record('claim');
    mutate(f);
    assert.throws(() => f.run('claim'), /四席|主区|无法归单|无可用席位/, String(mutate));
  }
});

// 切换前旧 Run 的派工与切换后同版重审分开计时，不用机器当前时间决定迁移资格。

test('历史迁移：#17 无标记、#28 失败和停止、#27 缺同期快照仅排除该类型，重新独立评审后可合入', () => {
  for (const state of ['succeeded', 'failed', 'stopped', 'review']) {
    const f = migrationFixture(state === 'review' ? 'succeeded' : state);
    if (state === 'review') f.specs.ctx_c = 'miyoo-role review';
    assert.throws(() => f.run('deliver'), /角色证据|退出|文件/);
    f.reconcile();
    assert.match(f.run('legacy', '--dispatch', 'ctx_c'), /legacy/);
    f.deliver();
    assert.match(f.run('deliver'), /通过/);
    assert.deepEqual(JSON.parse(f.extra.at(-1).body.slice(15)).implementations, ['ctx_a']);
    f.approve();
    assert.match(f.run('merge'), /通过/);
    f.specs.ctx_c += '\n被替换';
    assert.throws(() => f.run('merge'), /待核实/);
  }
});

test('历史迁移只认可仓主逐笔核实，切换、任务、身份、资源及原始证据缺项或冲突均拒绝', () => {
  for (const mutate of [
    f => { f.anchor.updated_at = '2026-12-13T11:00:00Z'; },
    f => { f.anchor.id++; },
    f => { f.anchor.body = '已被改写'; },
    f => { f.anchor.user.login = 'other'; },
    f => { f.anchor.created_at = f.anchor.updated_at = '2026-12-13T10:00:00Z'; },
    f => { f.pool.at(-1).liveness = 'unverifiable'; },
    f => { f.edit = info => { info.terminalResource.releaseError = 'busy'; }; },
    f => { f.edit = info => { info.projection.stage.activity = 'working'; }; },
    f => { f.edit = info => { info.dispatch.processIncarnation = 'other'; }; },
    f => { f.editList = w => { w.resource.ownerDispatchId = 'ctx_b'; }; },
    f => { f.editList = w => { w.resource.releaseError = 'busy'; }; },
    f => { f.editList = w => { w.projection.taskId = 'task_other'; }; },
    f => { f.editList = w => { w.runId = 'run_other'; }; },
    f => { f.files.ctx_c = ['x']; },
    f => { f.extra[0].updated_at = '2026-12-12T16:31:00Z'; },
    f => { f.extra[0].user.login = 'other'; },
    f => { f.extra.splice(1, 0, { ...f.extra[0], id: 2 }); },
    f => { f.commits += '\n' + base + ' 1796892601'; },
    ...['boundary', 'dispatch', 'issue', 'workspace', 'taskProof', 'receiptProof', 'original', 'agent', 'role', 'sha', 'base']
      .map(field => f => { f.extra[0].body = 'miyoo-workflow ' + JSON.stringify({
        ...JSON.parse(f.extra[0].body.slice(15)), [field]: 'other' }); }),
  ]) {
    const f = migrationFixture();
    f.reconcile();
    f.deliver();
    mutate(f);
    assert.throws(() => f.run('deliver'), /缺证|缺失|待核实|冲突|角色证据|未确认/, String(mutate));
  }
  const f = migrationFixture();
  f.times.ctx_c = ['2026-12-12 16:29:49', '2026-12-12T16:29:55Z'];
  f.cutoff = '9999999999';
  assert.throws(() => f.run('legacy', '--dispatch', 'ctx_c'), /缺证/);
  assert.throws(() => f.run('deliver'), /角色证据/);
  f.specs.ctx_c = 'miyoo-role review';
  assert.throws(() => f.run('deliver'), /文件/);
});

test('旧派工不能冒充成功实施或独立通过，同类型仅可辅助', () => {
  for (const state of ['failed', 'stopped']) {
    const f = migrationFixture(state);
    f.pool.reverse();
    f.times.ctx_a = ['2026-12-10 08:59:00', '2026-12-10T09:00:00Z'];
    f.reconcile();
    assert.throws(() => f.run('deliver'), /成功返修/);
  }
  for (const state of ['failed', 'stopped', 'succeeded']) {
    const f = migrationFixture(state);
    f.agents.ctx_c = 'claude';
    f.reconcile();
    f.deliver();
    f.record('review', { passedTests: 25 }, '--agent', 'claude');
    assert.throws(() => f.run('review', '--agent', 'claude'), /不独立/);
    f.comments = [];
    f.plan(true);
    f.pool.unshift(worker('ctx_b'));
    f.seal();
    f.phase('code-review', 'Code Review', '代码评审中');
    f.record('merge');
    assert.throws(() => f.run('merge'), /辅助/);
  }
  for (const state of ['failed', 'stopped', 'succeeded']) {
    const f = migrationFixture(state);
    f.pool.shift();
    f.commits = sha + ' ' + Date.parse('2026-12-10T09:05:00Z') / 1000;
    f.reconcile({ commit: sha });
    if (state !== 'succeeded') assert.throws(() => f.run('deliver'), /提交缺少/);
    else {
      f.deliver();
      assert.match(f.run('deliver'), /通过/);
      f.delta = '';
      assert.throws(() => f.run('deliver'), /提交缺少/);
    }
  }
});

test('无区复工回 Ready 后重新持锁取席，主区重入、重复工作区或无空席时拒绝', () => {
  for (const count of [3, 4]) {
    const f = sharedFixture(count);
    f.reconcile();
    f.trees = [];
    f.pool = [];
    f.extra.push(comment({ action: 'pause-shared', issue: 7 }, 0));
    f.record('claim');
    if (count === 4) {
      assert.throws(() => f.run('claim'), /无可用席位/);
      continue;
    }
    assert.match(f.run('claim'), /通过/);
    assert.throws(() => workflow(['claim', '7', '--run', 'r'], f.read, () => 'other'), /锁/);
    f.shared = [{ hostId: 'local', worktreeId: 'repo::main', state: 'working', orcaSessionId: 'new', updatedAt: f.now }];
    assert.throws(() => f.run('claim'), /主区|四席/);
    f.shared = [];
    f.trees.push({ ...tree(7), linkedIssue: null });
    assert.throws(() => f.run('claim'), /工作区/);
  }
});

test('同一历史任务停止后重派仅归属最后一笔回执，旧类型仍被排除', () => {
  const f = migrationFixture('stopped');
  const read = f.read;
  f.pool.unshift({ ...worker('ctx_e'), taskId: 'task_c', host: 'local', terminal: 'new' });
  f.runs.ctx_e = 'run_old';
  f.taskOverrides = tasks => {
    if (tasks.length !== 2) return;
    tasks.splice(0, 1);
    tasks[0].result = JSON.stringify({ messageId: 'msg_new', outcome: 'succeeded', provenance: 'worker_report',
      filesModified: [], reportedBy: 'new', completedBy: 'new', completedAt: '2026-12-10T09:30:00Z' });
    return { count: 1 };
  };
  f.read = (bin, args) => {
    if (bin !== 'orca') return read(bin, args);
    if (args[1] === 'worker-show' && args.includes('ctx_e')) {
      const info = JSON.parse(read(bin, args.map(a => a === 'ctx_e' ? 'ctx_c' : a)).replaceAll('ctx_c', 'ctx_e')
        .replaceAll('sender', 'new').replaceAll('stopped', 'succeeded').replaceAll('failed', 'completed')
        .replaceAll('process_succeeded', 'settled'));
      info.result.dispatch.dispatchedAt = '2026-12-10 09:15:00';
      info.result.dispatch.completedAt = '2026-12-10T09:30:00Z';
      return JSON.stringify(info);
    }
    const raw = read(bin, args);
    if (args[1] !== 'worker-list' || !args.includes('run_old')) return raw;
    const info = JSON.parse(raw);
    const next = JSON.parse(f.read(bin, ['orchestration', 'worker-show', '--dispatch', 'ctx_e'])).result;
    info.result.workers.push({ ...info.result.workers[0], dispatchId: 'ctx_e', workerState: 'succeeded',
      dispatchStatus: 'completed', projection: next.projection, agentTerminalHandle: 'new', resource: next.terminalResource });
    return JSON.stringify(info);
  };
  f.reconcile();
  assert.match(f.run('legacy', '--dispatch', 'ctx_c'), /legacy/);
  const record = f.record('legacy', {}, '--dispatch', 'ctx_e');
  const e = f.comments.pop();
  e.id = 2;
  e.created_at = e.updated_at = '2026-12-12T16:31:00Z';
  f.extra.push(e);
  assert.equal(record.task, 'task_c');
  f.deliver();
  assert.match(f.run('deliver'), /通过/);
  f.pool.shift();
  assert.throws(() => f.run('deliver'), /冲突|待核实/);
});

test('#29 移交端点须核对后继与最终释放，错单、活动或移交链冲突不得迁移', () => {
  const f = migrationFixture();
  const old = f.pool.at(-1);
  delete old.terminal;
  delete old.terminalState;
  f.edit = ({ terminalResource: r, projection: p }) => {
    Object.assign(r, { ownerDispatchId: 'ctx_a', priorOwnerDispatchIds: ['ctx_c'] });
    Object.assign(p.resource, { state: 'transferred', ownerDispatchId: 'ctx_a', terminalState: null });
  };
  f.editList = w => {
    w.projection.resource.state = 'transferred';
    w.agentTerminalHandle = w.resource = w.terminalState = null;
  };
  const read = f.read;
  f.read = (bin, args) => {
    const raw = read(bin, args);
    if (args[1] !== 'worker-show') return raw;
    const info = JSON.parse(raw);
    if (args.includes('ctx_c')) info.result.handedOnTo = f.next ?? 'ctx_a';
    if (args.includes('ctx_a')) {
      const previous = JSON.parse(read(bin, ['orchestration', 'worker-show', '--dispatch', 'ctx_c'])).result;
      info.result.terminalResource = previous.terminalResource;
      info.result.dispatch.processIncarnation = previous.dispatch.processIncarnation;
    }
    return JSON.stringify(info);
  };
  f.reconcile();
  f.deliver();
  assert.match(f.run('deliver'), /通过/);
  f.next = 'ctx_b';
  assert.throws(() => f.run('deliver'), /缺证/);
  f.next = 'ctx_a';
  old.liveness = 'unverifiable';
  assert.throws(() => f.run('deliver'), /执行者/);
  old.liveness = 'exited';
  f.taskOverrides = tasks => { tasks[0].task_title = '#17'; };
  assert.throws(() => f.run('deliver'), /单号/);
});

