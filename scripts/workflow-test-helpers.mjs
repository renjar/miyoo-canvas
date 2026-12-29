import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, linkSync, mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { workflow } from './workflow.mjs';
import { commitState, fileState } from './workflow-files.mjs';


export const fakeRoot = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'miyoo-virtual-worktree-')));
mkdirSync(path.join(fakeRoot, '.git'));
test.after(() => rmSync(fakeRoot, { recursive: true, force: true }));

export const base = 'a'.repeat(40), sha = 'b'.repeat(40), branch = 'issue-7-样例';
export const pageInfo = { hasNextPage: false };
export function row(number, label = 'in-progress', board = 'In Progress') {
  const optionId = { 'In Progress': '7eebd2fe', 'Code Review': '5c2be68c',
    'Awaiting Acceptance': 'eabba253', Ready: '53ff3fd2', Backlog: '32df0001' }[board];
  return { number, body: '## 目标\n修复\n## 范围与约束\n脚本\n## 验收标准与产出\n测试',
    labels: { nodes: [{ name: label }], pageInfo }, projectItems: { pageInfo,
      nodes: [{ project: { id: 'PVT_kwHOALfIWM4BvaXL' }, fieldValueByName: { name: board, optionId } }] } };
}
export function tree(n) {
  const checkout = n === 7 ? fakeRoot : 'work-' + n;
  return { id: 'repo::' + checkout, path: checkout, git: { path: checkout, branch: 'refs/heads/issue-' + n + '-样例', head: sha }, repoId: 'repo', linkedIssue: n, displayName: 'issue-' + n + '-样例',
    hostId: 'local', workspaceStatus: 'in-progress', head: sha, branch: 'refs/heads/issue-' + n + '-样例' };
}
export function worker(id, n = 7) {
  return { workspace: tree(n).id, dispatchId: id, taskId: 'task_' + id.slice(4), state: 'succeeded', liveness: 'exited', terminalState: 'released' };
}
export function comment(data, id = 1) {
  const time = new Date(Date.parse('2026-12-10T10:00:00Z') + id * 60000).toISOString();
  return { user: { login: 'zhoujieh' }, author_association: 'OWNER', id,
    created_at: time, updated_at: time,
    html_url: 'https://github.com/zhoujieh/miyoo-canvas/issues/7#issuecomment-' + id,
    body: typeof data === 'string' ? data : 'miyoo-workflow ' + JSON.stringify(data) };
}

export function fixture() {
  const f = { events: [], rows: [row(7)], main: base, trees: [tree(7)], remote: sha, comments: [],
    pool: [worker('ctx_a')], agents: { ctx_a: 'codex', ctx_b: 'claude', ctx_c: 'antigravity', ctx_d: 'claude' },
    runs: {}, specs: {}, files: {}, extra: [], commits: sha + ' 1796892600', cutoff: '1',
    message: '完成 Refs #7', owner: () => 'r', scope: 'all' };
  f.read = (bin, args) => {
    const [cmd, sub] = args;
    if (bin === 'gh') {
      assert.equal(cmd, 'api');
      if (sub === 'graphql') return JSON.stringify([{ data: { repository: { issues: { nodes: f.rows, pageInfo } } } }]);
      return JSON.stringify([sub.includes('/7/comments') ? [...f.extra, ...f.comments, ...f.events] : f.pause ?? []]);
    }
    if (bin === 'git') {
      if (cmd === '--no-optional-locks') {
        if (args[3] === 'rev-parse') return args[4] === '--show-toplevel' ? fakeRoot : sha;
        if (args[3] === 'reflog') return sha;
        if (args[3] === 'symbolic-ref') return 'refs/heads/' + branch;
        assert.equal(args[3], 'ls-files');
        return '';
      }
      if (cmd === 'diff-tree') return f.delta ?? 'M sample';
      if (cmd === 'rev-parse') return '模拟公用目录';
      if (cmd === 'worktree') return f.checkouts ?? f.trees.map(t =>
        'worktree ' + t.path + '\0HEAD ' + t.head + '\0branch ' + t.branch + '\0\0').join('');
      if (cmd === 'log' && sub === '--format=%H %ct') return f.commits;
      if (cmd === 'log' && sub === '--reverse') return f.cutoff;
      if (cmd === 'log') return f.message;
      if (cmd === 'merge-base') {
        if (f.diverged) throw Error('主线不包含');
        return '';
      }
      const ref = 'refs/heads/' + (f.branch ?? branch);
      if (cmd === 'ls-remote') return f.main + '\trefs/heads/main' + (f.trees.some(t => t.linkedIssue === 7) ? '\n' + f.remote + '\t' + ref : '');
      assert.equal(cmd, 'for-each-ref');
      return 'refs/heads/main ' + f.main + ' refs/remotes/origin/main' +
        (f.trees.some(t => t.linkedIssue === 7) ? '\n' + ref + ' ' + sha + ' ' + (f.tracking ?? 'refs/remotes/origin/' + (f.branch ?? branch)) : '');
    }
    assert.equal(bin, 'orca');
    const wrap = result => JSON.stringify({ ok: true, result });
    if (cmd === 'agent' && sub === 'list') {
      return wrap({ hostScope: { omittedHostIds: [] }, truncated: false, agents: [] });
    }
    if (cmd === 'worktree') return wrap({ truncated: !!f.truncated, totalCount: f.trees.length + 1,
      hostScope: { omittedHostIds: [] }, worktrees: [...f.trees, { repoId: 'repo', isMainWorktree: true,
        head: f.main, workspaceStatus: 'todo', branch: 'refs/heads/main' }] });
    if (sub === 'worker-list') {
      const second = args.includes('--cursor');
      return wrap({ workers: second ? f.pool.slice(1) : f.pool.slice(0, 1),
        nextCursor: second ? null : 'page', scope: { source: f.scope } });
    }
    if (sub === 'inbox') {
      assert.equal(args[args.indexOf('--terminal') + 1], 'run:run_test');
      return wrap({ messages: f.verdicts });
    }
    if (sub === 'task-list') {
      const runId = args[args.indexOf('--run') + 1];
      const tasks = f.pool.filter(w => (f.runs[w.dispatchId] ?? 'run_test') === runId).map(w => {
        const id = w.dispatchId;
        const readOnly = ['ctx_b', 'ctx_d'].includes(id);
        return { id: w.taskId, run_id: runId, task_title: '#7 ' + (readOnly ? '只读复审' : '开发实现'),
          spec: f.specs[id] ?? (readOnly ? '选用：评审\nmiyoo-role review\n只读评审，不修改文件' :
            'miyoo-role implement\n实现功能并提交'), status: 'completed', created_at: '2026-12-10 08:59:00',
          result: JSON.stringify({ provenance: 'worker_report', filesModified: f.files[id] ?? [], outcome: 'succeeded',
            completedAt: f.times?.[id]?.[1] ?? (id === 'ctx_b' ? f.completed ?? '2026-12-10T10:01:40.201Z' : '2026-12-10T10:00:00Z'),
            reportedBy: 'sender', completedBy: 'sender', messageId: id === 'ctx_b' ? 'msg_review' : 'msg_' + id }) };
      });
      return wrap({ runId, count: tasks.length, tasks, ...f.taskOverrides?.(tasks) });
    }
    assert.equal(sub, 'worker-show');
    const id = args[args.indexOf('--dispatch') + 1];
    const review = id === 'ctx_b';
    return wrap({ terminalResource: { terminalHandle: 'sender', endpointId: 'endpoint-' + id,
        endpointIncarnation: 'structured:session-' + id, worktreeId: tree(7).id, ownerDispatchId: id },
      dispatch: { id, processIncarnation: 'structured:session-' + id, status: 'completed', runId: f.runs[id] ?? 'run_test', taskId: 'task_' + id.slice(4), assigneeHandle: 'sender',
      dispatchedAt: f.times?.[id]?.[0] ?? (review ? f.started ?? '2026-12-10 10:01:10' : '2026-12-10 09:00:00'),
      completedAt: f.times?.[id]?.[1] ?? (review ? f.completed ?? '2026-12-10T10:01:40.201Z' : '2026-12-10T10:00:00Z') },
      worker: { dispatchId: id, worktreeId: f.other ?? tree(7).id, agentTerminalHandle: 'sender', state: review ? f.state ?? 'succeeded' : 'succeeded',
        startOptions: { resolvedWorktreeId: tree(7).id, agent: f.agents[id], launch: { effective: { agent: f.effective?.[id] } } } } });
  };
  f.run = (action, ...more) => workflow([action, '7', '--run', f.runId ?? 'r', ...more], f.read, f.owner);
  f.record = (action, extra = {}, ...args) => {
    let template;
    assert.throws(() => f.run(action, ...args), e => {
      if (!e.message.includes('miyoo-workflow ')) return false;
      template = JSON.parse(e.message.split('\nmiyoo-workflow ')[1]);
      return true;
    });
    if (action === 'in-review') template.scene = '样例场景实测通过';
    const entry = comment({ ...template, ...extra }, f.comments.length + 1);
    if (f.extra.length) entry.id += 10;
    f.comments.push(entry);
    return template;
  };
  f.event = (body, created, id) => {
    const e = comment(body, id);
    e.created_at = e.updated_at = created;
    f.events.push(e);
    return e;
  };
  f.seal = (time = '2026-12-10T10:01:45Z', id = 102) => f.event(f.run('files-after'), time, id);
  f.archive = () => {
    const prior = f.pool.shift();
    const open = f.run('files-before', '--agent', 'claude', '--role', 'review');
    f.pool.unshift(prior);
    const failed = prior.state === 'failed';
    if (!failed) f.times = { ...f.times, ctx_d: ['2026-12-10 10:00:01', '2026-12-10T10:00:03Z'] };
    f.event(open, failed ? '2026-12-10T09:12:00Z' : '2026-12-10T10:00:00Z', 5);
    f.seal(failed ? '2026-12-10T09:25:10Z' : '2026-12-10T10:00:04Z', 6);
  };
  f.deliver = () => {
    f.record('deliver');
    const entry = f.comments.pop();
    entry.id = 10;
    entry.created_at = entry.updated_at = '2026-12-10T10:00:05Z';
    f.extra.push(entry);
  };
  f.phase = (label, board, note) => {
    f.rows[0] = row(7, label, board);
    f.trees[0].workspaceStatus = label === 'in-progress' ? label : 'in-review';
    f.trees[0].comment = note && note + ' ' + f.trees[0].head;
  };
  f.plan = (auxiliary = false) => {
    if (!f.extra.length) f.deliver();
    const args = ['--agent', 'claude', ...(auxiliary ? ['--auxiliary'] : [])];
    f.record('review', { passedTests: 25 }, ...args);
    const output = f.run('review', ...args).split('\n');
    const subject = output.at(-1);
    if (!auxiliary) assert.match(subject, /^MiYoo #7 评审通过 [0-9a-f]{20}$/);
    else assert.ok(!subject.includes('评审通过'));
    f.specs.ctx_b = '选用：claude\nmiyoo-role review\n' + output.find(line => line.startsWith('miyoo-review ')) + '\n只读评审，不修改文件';
    f.verdicts = [{ id: 'msg_review', type: 'worker_done', subject, run_id: 'run_test', from_handle: 'sender',
      to_handle: 'run:run_test', created_at: '2026-12-10T10:01:40Z',
      payload: JSON.stringify({ dispatchId: 'ctx_b', taskId: 'task_b', outcome: 'succeeded' }) }];
  };
  f.approve = () => {
    f.plan();
    f.pool.unshift(worker('ctx_b'));
    f.seal();
    assert.match(f.run('code-review'), /核对通过/);
    f.phase('code-review', 'Code Review', '代码评审中');
    f.record('merge');
  };
  return f;
}


export function retained(f, n = 7) {
  const workspace = tree(n).id;
  const session = '11111111-2222-3333-4444-555555555555';
  const incarnation = 'structured:' + session;
  const pane = 'structured-agent-session-' + session + ':';
  const terminal = 'sender';
  const chat = { state: 'done', change: () => {}, calls: [], manual: [] };
  const pool = ['ctx_c', 'ctx_a'].map(id => ({
    ...worker(id, n), host: 'local', terminal, terminalState: 'retained', liveness: 'live',
  }));
  f.agents.ctx_c = 'codex';
  if (n === 7) f.pool = pool;
  else f.pool.push(...pool);
  const original = f.read;
  f.read = (bin, args) => {
    if (bin !== 'orca') return original(bin, args);
    chat.calls.push(args.join(' '));
    const [cmd, sub] = args;
    const place = { worktreeId: workspace, orcaSessionId: session, agent: 'codex',
      kind: 'chat', hostId: 'local', paneKey: pane + 'current', state: chat.state };
    let value;
    if (cmd === 'agent' && sub === 'show') {
      assert.equal(args[2], 'orca_session_id:' + session);
      value = { kind: 'chat', orcaSessionId: session, places: [place] };
    } else {
      value = JSON.parse(original(bin, args)).result;
      if (cmd === 'agent' && args.includes('id:' + workspace)) value.agents = [place, ...chat.manual];
      if (sub === 'task-list') {
        for (const task of value.tasks) {
          task.completed_at = JSON.parse(task.result).completedAt;
          if (task.id === 'task_new') Object.assign(task, { status: 'dispatched', result: null, completed_at: null });
        }
      }
      if (sub === 'worker-show' && pool.some(w => w.dispatchId === value.dispatch.id && w.terminal === terminal)) {
        const { dispatch: d, worker: w } = value;
        const current = d.id === 'ctx_new';
        if (current) {
          Object.assign(d, { status: 'dispatched', dispatchedAt: '2026-12-10 10:01:00', completedAt: null });
          w.state = 'ready';
        }
        Object.assign(d, { processIncarnation: incarnation, assigneePaneKey: pane + d.id, hostScope: { hostId: 'local' } });
        Object.assign(w, { worktreeId: workspace, agentTerminalHandle: terminal, residualResources: [],
          stage: current ? 'input_accepted' : 'settled',
          effects: [{ kind: 'terminal', id: terminal, role: 'agent' }, { kind: 'dispatch_input', id: terminal, state: 'accepted' }] });
        w.startOptions.resolvedWorktreeId = workspace;
        value.terminal = null;
        value.handedOnTo = null;
        value.observation = { status: 'live', addressable: true, exactWorker: true };
        value.terminalResource = { id: 'resource-' + d.id, endpointIncarnation: incarnation, endpointId: 'endpoint',
          terminalHandle: terminal, worktreeId: workspace, ownershipState: 'external', releaseState: 'not_requested',
          recoveryAttemptCount: 0, priorOwnerDispatchIds: [], releaseRequestedAt: null, releaseCompletedAt: null, releaseError: null, autoReleaseAt: null,
          retainedReason: 'external_terminal', ownerDispatchId: d.id, originDispatchId: d.id };
        value.projection = { dispatchId: d.id, taskId: d.taskId, runId: d.runId, workspace: { id: workspace },
          host: { id: 'local' }, provider: { id: 'codex' }, liveness: { verdict: 'live' },
          outcome: current ? 'in_progress' : 'succeeded',
          stage: { worker: w.state, dispatch: d.status, detail: w.stage, activity: chat.state },
          resource: { id: value.terminalResource.id, ownerDispatchId: d.id, state: 'external',
            releaseState: 'not_requested', terminalState: 'retained' } };
      }
    }
    chat.change(sub, value, args);
    return JSON.stringify({ ok: true, result: value });
  };
  chat.resume = () => {
    f.agents.ctx_new = 'codex';
    pool.unshift({ ...pool[0], ...worker('ctx_new', n), state: 'ready', liveness: 'live',
      terminalState: 'retained', outcome: 'in_progress' });
    chat.state = 'working';
  };
  return chat;
}


export function delayedImplementation(files) {
  const f = fixture();
  f.pool.unshift(worker('ctx_c'));
  f.runs.ctx_c = 'run_feature';
  f.agents.ctx_c = 'claude';
  f.cutoff = '1800000000';
  f.times = { ctx_a: ['2026-12-10 09:00:00', '2026-12-10T09:30:00Z'],
    ctx_c: ['2026-12-10 09:31:00', '2026-12-10T10:00:00Z'] };
  f.commits = sha + ' 1796896801\n' + 'c'.repeat(40) + ' 1796894700';
  f.specs.ctx_c = 'miyoo-role implement\n参照只读评审记录，调整脚本并交接给下一位，下一位统一提交。';
  f.taskOverrides = tasks => {
    const task = tasks.find(t => t.id === 'task_c');
    if (task) task.task_title = '#7 接续现有工作';
  };
  f.files.ctx_c = files;
  return f;
}


export function failedReview({ reported = false, archive = true } = {}) {
  const f = fixture();
  f.pool.unshift({ ...worker('ctx_d'), state: 'failed', terminal: 'sender', host: 'local' });
  f.times = { ctx_a: ['2026-12-10 09:00:00', '2026-12-10T09:10:00Z'],
    ctx_d: ['2026-12-10 09:15:00', '2026-12-10T09:25:00Z'],
    ctx_c: ['2026-12-10 09:30:00', '2026-12-10T10:00:00Z'] };
  const read = f.read;
  const runId = 'run_test', dispatchId = 'ctx_d', taskId = 'task_d', worktreeId = tree(7).id;
  const ids = { runId, dispatchId, taskId };
  const resource = { id: 'wtr_d', worktreeId, ownershipState: 'released', releaseState: 'released',
    terminalHandle: 'sender', endpointId: 'endpoint-d', endpointIncarnation: 'structured:session-d',
    ownerDispatchId: dispatchId, originDispatchId: dispatchId, priorOwnerDispatchIds: [],
    releaseCompletedAt: '2026-12-10 09:25:02', releaseError: null };
  const projection = { ...ids, id: dispatchId, outcome: 'failed', workspace: { id: worktreeId },
    host: { id: 'local' }, provider: { id: 'claude' }, liveness: { verdict: 'exited' },
    stage: { worker: 'failed', dispatch: 'failed', detail: 'settled' },
    resource: { id: 'wtr_d', ownerDispatchId: dispatchId, state: 'released',
      releaseState: 'released', terminalState: 'released' } };
  f.read = (bin, args) => {
    if (bin === 'orca' && args[1] === 'worker-list' && args.includes('--full')) {
      const full = { ...ids, workerState: 'failed', dispatchStatus: 'failed', agentTerminalHandle: 'sender',
        terminalState: 'released', resource: structuredClone(resource), projection: structuredClone(projection) };
      const page = { scope: { source: 'flag', run: runId }, workers: [full] };
      f.listChange?.(full, page);
      return JSON.stringify({ ok: true, result: page });
    }
    const reply = read(bin, args);
    if (bin !== 'orca') return reply;
    const { result } = JSON.parse(reply);
    if (args[1] === 'worker-show' && args.includes('ctx_d')) {
      Object.assign(result.dispatch, { status: 'failed', task_id: taskId, hostScope: { hostId: 'local' },
        processIncarnation: 'structured:session-d' });
      Object.assign(result.worker, { state: 'failed', stage: 'settled', agentTerminalHandle: 'sender', residualResources: [] });
      result.worker.startOptions.resolvedWorktreeId = worktreeId;
      result.projection = structuredClone(projection);
      result.terminalResource = structuredClone(resource);
      f.failChange?.(result);
    }
    if (args[1] === 'task-list') {
      const t = result.tasks.find(x => x.id === 'task_d');
      if (t) {
        t.status = reported ? 'failed' : 'blocked';
        t.result = reported ? JSON.stringify({ ...JSON.parse(t.result), outcome: 'failed' }) : null;
      }
    }
    return JSON.stringify({ ok: true, result });
  };
  if (archive) f.archive();
  return f;
}


export function changeReport(f, id, body) {
  const read = f.read;
  f.read = (bin, args) => {
    const raw = read(bin, args);
    if (bin !== 'orca' || args[1] !== 'task-list') return raw;
    const data = JSON.parse(raw);
    const task = data.result.tasks.find(t => t.id === id);
    if (task?.result) task.result = JSON.stringify({ ...JSON.parse(task.result), body });
    return JSON.stringify(data);
  };
}


export function gitFixture(t, { failed = false } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'miyoo-file-proof-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', env: {
    ...process.env, GIT_CONFIG_GLOBAL: path.join(root, '.git', 'empty-config'), GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_DATE: '2026-12-10T09:03:00Z', GIT_COMMITTER_DATE: '2026-12-10T09:03:00Z',
  } }).trimEnd();
  const write = (name, contents) => writeFileSync(path.join(root, name), contents);
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'MiYoo Fixture');
  git('config', 'user.email', 'fixture@example.invalid');
  write('tracked', 'base');
  git('add', 'tracked');
  git('commit', '-qm', 'base');
  const main = git('rev-parse', 'HEAD');
  git('checkout', '-qb', branch);
  write('tracked', 'candidate');
  git('commit', '-qam', '样例 Refs #7');
  const head = git('rev-parse', 'HEAD');
  const f = failed ? failedReview({ reported: true, archive: false }) : fixture();
  const original = f.read;
  f.main = main;
  const target = f.trees[0];
  Object.assign(target, { path: root, head, id: 'repo::' + root });
  Object.assign(target.git, { path: root, head });
  f.read = (bin, args) => {
    if (bin === 'git') {
      if (['--no-optional-locks', 'merge-base', 'ls-tree', 'diff-tree'].includes(args[0]) ||
          (args[0] === 'log' && args[1] !== '--reverse')) return git(...args);
      return original(bin, args).replaceAll(sha, head);
    }
    const raw = original(bin, args);
    return bin === 'orca' ? raw.replaceAll(tree(7).id, 'repo::' + root) : raw;
  };
  return { f, root, git, write, main, head };
}


export function measure({ git, root, head }) {
  return fileState(git, { workspace: { path: root }, branch, head });
}

export function prepareIgnored(sample) {
  const { root, git, write } = sample;
  const mkdir = dir => mkdirSync(path.join(root, dir), { recursive: true });
  mkdir('node_modules/.cache');
  mkdir('.artifacts/nested');
  mkdir('nested');
  write('.gitignore', 'node_modules/\n.artifacts/\n*.log\n');
  write('nested/.gitignore', 'data/\n');
  mkdir('nested/data');
  write('.git/info/exclude', 'ignored-script.mjs\n');
  write('.git/global-rules', '.hidden/\n');
  // 该命令仅改变临时 Git 仓中专用的测试配置。
  git('config', '--file', '.git/empty-config', 'core.excludesFile', path.join(root, '.git/global-rules'));
  mkdir('.hidden');
  for (const file of ['ignored-script.mjs', '.hidden/plain', '.artifacts/nested/noext',
    'node_modules/.cache/tool', 'nested/data/.bytes', 'run.log']) {
    assert.equal(git('check-ignore', '--', file), file);
  }
}


export function moveMain(git, shaForTree, parents, message) {
  const treeId = git('rev-parse', shaForTree + '^{tree}');
  const args = ['commit-tree', treeId, ...parents.flatMap(p => ['-p', p]), '-m', message];
  const next = git(...args);
  git('update-ref', 'refs/heads/main', next);
  return next;
}


export function sharedFixture(busy = 3) {
  const f = fixture();
  f.trees[0].workspaceStatus = 'todo';
  f.rows = [row(7, 'ready', 'Ready'), ...Array.from({ length: busy }, (_, i) => row(i + 1))];
  f.shared = [];
  f.pauses = new Map();
  f.lastEvent = 2;
  f.now = Math.floor(Date.now() / 1000) * 1000;
  for (const n of [15, 16]) {
    const issue = row(n);
    issue.labels.nodes.push({ name: 'blocked' });
    issue.lastEditedAt = null;
    f.rows.push(issue);
  }
  const original = f.read;
  f.read = (bin, args) => {
    const id = Number(args[1]?.match(/issues\/(15|16)\//)?.[1]);
    if (bin === 'gh' && id) {
      if (args[1].includes('/events')) return JSON.stringify([[{ event: 'labeled', id: f.lastEvent,
        label: { name: 'blocked' }, created_at: new Date(f.now - 60000).toISOString() }]]);
      return JSON.stringify([f.pauses.has(id) ? [f.pauses.get(id)] : []]);
    }
    const raw = original(bin, args);
    if (bin !== 'orca') return raw;
    const data = JSON.parse(raw);
    if (args[0] === 'worktree') Object.assign(data.result.worktrees.at(-1), { id: 'repo::main', hostId: 'local' });
    if (args[0] === 'agent' && args.includes('id:repo::main')) Object.assign(data.result, {
      agents: f.shared, truncated: !!f.partial });
    return JSON.stringify(data);
  };
  f.reconcile = () => {
    assert.throws(() => f.run('audit'), e => {
      for (const line of e.message.split('\n').filter(s => s.startsWith('miyoo-workflow '))) {
        const data = JSON.parse(line.slice(15));
        assert.ok(!('sha' in data || 'after' in data || 'role' in data));
        const time = new Date(f.now - 5000).toISOString();
        f.pauses.set(data.issue, { ...comment({ ...data, cause: data.issue === 15 ? 'technical' : 'user',
          reason: '暂停依据', resumeWhen: '阻塞解除后重新取席', expiresAt: new Date(f.now + 3600000).toISOString() }),
        created_at: time, updated_at: time });
      }
      return f.pauses.size === 2;
    });
  };
  return f;
}


export function migrationFixture(state = 'succeeded') {
  const f = fixture();
  const original = f.read;
  const date = '2026-12-12T16:29:49Z';
  f.anchor = { id: 7655588595, body: '切换原始依据', issue_url: 'https://api.github.com/repos/zhoujieh/miyoo-canvas/issues/27',
    user: { login: 'zhoujieh' }, author_association: 'OWNER', created_at: date, updated_at: date };
  f.runs.ctx_c = 'run_old';
  f.pool.push({ ...worker('ctx_c'), state, host: 'local', terminal: 'sender' });
  f.specs.ctx_c = '历史任务';
  f.times = { ctx_c: ['2026-12-10 09:00:00', '2026-12-10T09:10:00Z'],
    ctx_a: ['2026-12-13 09:00:00', '2026-12-13T10:00:00Z'],
    ctx_b: ['2026-12-13 10:01:10', '2026-12-13T10:01:40Z'] };
  f.taskOverrides = tasks => {
    const old = tasks.find(t => t.id === 'task_c');
    if (old && state !== 'succeeded') {
      old.status = state === 'stopped' ? 'blocked' : 'failed';
      old.result = state === 'stopped' ? null : JSON.stringify({ ...JSON.parse(old.result), outcome: 'failed' });
    }
  };
  f.read = (bin, args) => {
    if (bin === 'gh' && args[1].includes('issues/comments/')) return JSON.stringify(f.anchor);
    const raw = original(bin, args);
    if (bin !== 'orca') return raw;
    if (args[1] === 'inbox') return raw.replaceAll('2026-12-10', '2026-12-13');
    if (args[1] === 'worker-show' && args.includes('ctx_c')) {
      const info = JSON.parse(raw);
      const { worker: w, dispatch: d, terminalResource: r } = info.result;
      const status = state === 'succeeded' ? 'completed' : 'failed';
      Object.assign(w, { state, stage: state === 'stopped' ? 'process_stopped' : 'settled', residualResources: [] });
      Object.assign(d, { status, task_id: d.taskId, createdAt: d.dispatchedAt, hostScope: { hostId: 'local' } });
      Object.assign(r, { id: 'resource', originDispatchId: d.id, priorOwnerDispatchIds: [],
        ownershipState: 'released', releaseState: 'released', releaseCompletedAt: d.completedAt, releaseError: null });
      info.result.projection = { id: d.id, dispatchId: d.id, taskId: d.taskId, runId: d.runId, outcome: state,
        workspace: { id: w.worktreeId }, host: { id: 'local' }, liveness: { verdict: 'exited' },
        stage: { worker: state, dispatch: status, detail: w.stage, activity: 'unknown' },
        resource: { id: r.id, ownerDispatchId: d.id, releaseState: 'released', terminalState: 'released', state: 'released' } };
      f.edit?.(info.result);
      return JSON.stringify(info);
    }
    if (args[1] === 'worker-list' && args.includes('run_old')) {
      const { worker, dispatch, terminalResource, projection } =
        JSON.parse(f.read('orca', ['orchestration', 'worker-show', '--dispatch', 'ctx_c'])).result;
      projection.resource = { state: 'released' };
      const full = { dispatchId: dispatch.id, runId: dispatch.runId, taskId: dispatch.taskId, projection, resource: terminalResource,
        workerState: worker.state, dispatchStatus: dispatch.status, agentTerminalHandle: 'sender', terminalState: 'released' };
      f.editList?.(full);
      return JSON.stringify({ ok: true, result: { scope: { source: 'flag', run: 'run_old' }, workers: [full] } });
    }
    return raw;
  };
  const record = f.record;
  f.record = (...args) => {
    const data = record(...args);
    const e = f.comments.at(-1);
    e.created_at = e.updated_at = e.created_at.replace('2026-12-10', '2026-12-13');
    return data;
  };
  f.reconcile = (extra = {}) => {
    f.record('legacy', extra, '--dispatch', 'ctx_c');
    const entry = f.comments.pop();
    entry.created_at = entry.updated_at = '2026-12-12T16:30:00Z';
    f.extra.push(entry);
    return entry;
  };
  const deliver = f.deliver;
  f.deliver = () => {
    deliver();
    f.extra.at(-1).created_at = f.extra.at(-1).updated_at = '2026-12-13T10:00:05Z';
  };
  f.seal = () => f.event(f.run('files-after'), '2026-12-13T10:01:45Z', 102);
  return f;
}

