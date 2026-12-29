import { execFileSync, spawn } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadBundledModule } from '../packages/canvas/test/helpers/esbuild-test-helper.mjs';

const ROOT_DIR = path.resolve(fileURLToPath(new URL('../', import.meta.url)));
const SERVER_ENTRY = path.join(ROOT_DIR, 'packages', 'server', 'src', 'server.mjs');
const FORBIDDEN_PORTS = new Set([47631, 47632]);
const POLLUTED_ENV = {
  ORCA_AGENT_SESSION_ID: 'orca_session_id:fake-self',
  ORCA_BOT_TOOLS_TOKEN: 'fake-bot-tools-token',
  ORCA_AGENT_SESSION_SPAWN_TOKEN: 'fake-spawn-token',
};

function readGitSha(short = false) {
  const args = short ? ['rev-parse', '--short', 'HEAD'] : ['rev-parse', 'HEAD'];
  return execFileSync('git', args, { cwd: ROOT_DIR, encoding: 'utf8' }).trim();
}

function runPollutedNodeProbe(probeScript) {
  return new Promise((resolve, reject) => {
    const proc = spawn(
      process.execPath,
      ['--input-type=module', '-e', probeScript],
      {
        cwd: ROOT_DIR,
        env: { ...process.env, ...POLLUTED_ENV },
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
    let out = '';
    let err = '';
    proc.stdout?.on('data', chunk => { out += String(chunk); });
    proc.stderr?.on('data', chunk => { err += String(chunk); });
    proc.once('error', reject);
    proc.once('exit', code => {
      if (code !== 0) {
        reject(new Error(`探针子进程退出码 ${code}：${err.trim().slice(-300)}`));
        return;
      }
      const lastLine = out.trim().split(/\r?\n/).filter(Boolean).at(-1) ?? '';
      resolve(JSON.parse(lastLine));
    });
  });
}

async function runServerBootCheck() {
  const tempRoot = await mkdtemp(path.join(tmpdir(), 'miyoo-verify-rt-'));
  const miyooHome = path.join(tempRoot, 'home');
  const projectDir = path.join(tempRoot, 'proj');
  await mkdir(miyooHome, { recursive: true });
  await mkdir(projectDir, { recursive: true });

  let child = null;
  let outputTail = '';
  try {
    child = spawn(
      process.execPath,
      [SERVER_ENTRY, '--project', projectDir, '--port', '0'],
      {
        cwd: ROOT_DIR,
        env: {
          ...process.env,
          ...POLLUTED_ENV,
          MIYOO_HOME: miyooHome,
          MIYOO_IDLE_MS: '60000',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );

    const { origin, hostHeader } = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`临时 miyoo-server 启动超时（输出尾部：${outputTail.slice(-300)}）`));
      }, 15_000);
      const onChunk = chunk => {
        const text = String(chunk);
        outputTail = (outputTail + text).slice(-2000);
        const match = outputTail.match(/http:\/\/(127\.0\.0\.1|miyoo\.localhost|localhost):(\d+)/);
        if (match) {
          const host = match[1];
          const port = Number(match[2]);
          if (FORBIDDEN_PORTS.has(port)) {
            clearTimeout(timer);
            reject(new Error(`检测到禁止端口 ${port}`));
            return;
          }
          clearTimeout(timer);
          resolve({ origin: `http://127.0.0.1:${port}`, hostHeader: `${host}:${port}` });
        }
      };
      child.stdout?.on('data', onChunk);
      child.stderr?.on('data', onChunk);
      child.once('error', err => {
        clearTimeout(timer);
        reject(err);
      });
      child.once('exit', code => {
        clearTimeout(timer);
        reject(new Error(`临时 miyoo-server 提前退出 code=${code}（输出尾部：${outputTail.slice(-300)}）`));
      });
    });

    const statusUrl = `http://${hostHeader}/api/status`;
    const res = await fetch(statusUrl, { signal: AbortSignal.timeout(5000) });
    if (res.status !== 200) {
      throw new Error(`/api/status 返回非 200 状态：${res.status} (${statusUrl})`);
    }
    const body = await res.json();
    return {
      name: 'server-boot-polluted-env',
      ok: true,
      detail: `临时服务 ${statusUrl} /api/status=200 ok=${String(body?.ok ?? true)} (origin=${origin})`,
    };
  } finally {
    if (child && child.exitCode === null && !child.killed) {
      child.kill('SIGTERM');
      await new Promise(resolve => {
        const killer = setTimeout(() => {
          try { child.kill('SIGKILL'); } catch { /* ignore */ }
          resolve();
        }, 2000);
        child.once('exit', () => { clearTimeout(killer); resolve(); });
      });
    }
    await rm(tempRoot, { recursive: true, force: true }).catch(() => {});
  }
}

async function runBotHomeChatResolveCheck() {
  const probeScript = [
    "import { createOrcaHostAdapter } from './packages/server/src/host-wakeup.mjs';",
    "import { createOrcaCliOps, tryParseOrcaJson } from './packages/server/src/orca-workspace.mjs';",
    'const adapter = createOrcaHostAdapter();',
    'const cli = createOrcaCliOps();',
    'const listed = await adapter.listBots({ force: true });',
    "if (!listed?.ok || !Array.isArray(listed.bots) || listed.bots.length === 0) { console.log(JSON.stringify({ ok: false, step: 'listBots', listed })); process.exit(0); }",
    'const target = listed.bots.find(b => b.status === "available") ?? listed.bots[0];',
    "const selector = String(target.targetAddress || target.id).replace(/^bot:/, '').trim();",
    "const { stdout } = await cli.runExec(['bot', 'chats', '--bot', selector, '--json'], { timeout: 8000 });",
    'const parsed = tryParseOrcaJson(stdout);',
    'const chats = Array.isArray(parsed?.result?.chats) ? parsed.result.chats : [];',
    "const chosen = chats.find(c => c?.home === true && c?.homeOf === 'owner') ?? chats.find(c => c?.home === true) ?? chats.find(c => !c?.closed) ?? chats[0] ?? null;",
    "if (!chosen?.id) { console.log(JSON.stringify({ ok: false, step: 'botChats', selector, count: chats.length })); process.exit(0); }",
    "const sessionId = chosen.id.startsWith('orca_session_id:') ? chosen.id : 'orca_session_id:' + chosen.id;",
    'const inspected = await adapter.inspectSession({ sessionId });',
    'console.log(JSON.stringify({ ok: inspected?.ok === true, selector, sessionId, inspectedOk: inspected?.ok, reason: inspected?.reason ?? null }));',
  ].join('\n');
  const parsed = await runPollutedNodeProbe(probeScript);
  if (!parsed?.ok) {
    throw new Error(`真实 Bot Home Chat 解析/预检失败：${JSON.stringify(parsed)}`);
  }
  return {
    name: 'bot-home-chat-resolve-polluted-env',
    ok: true,
    detail: `bot=${parsed.selector} sessionId=${parsed.sessionId} inspectSession.ok=true`,
  };
}

async function runBotSendProbeCheck() {
  const probeScript = [
    "import { createOrcaHostAdapter } from './packages/server/src/host-wakeup.mjs';",
    "import { buildSanitizedOrcaEnv, STRIPPED_ORCA_PARENT_ENV_KEYS } from './packages/server/src/orca-workspace.mjs';",
    'const cleanEnv = buildSanitizedOrcaEnv(process.env);',
    'const leaked = STRIPPED_ORCA_PARENT_ENV_KEYS.filter(k => k in cleanEnv);',
    "const res = await createOrcaHostAdapter().sendToBot({ targetAddress: 'bot:__nonexistent_probe__', subject: 'probe', text: 'probe' });",
    'console.log(JSON.stringify({ leaked, res }));',
  ].join('\n');
  const { leaked, res } = await runPollutedNodeProbe(probeScript);
  if (Array.isArray(leaked) && leaked.length > 0) {
    throw new Error(`环境变量未剥离干净：${leaked.join(', ')}`);
  }
  const msg = typeof res?.message === 'string' ? res.message.trim() : '';
  const ok = res?.ok === false
    && res?.definiteNotSent === true
    && res?.unconfirmed === false
    && res?.reason !== '1'
    && res?.reason !== 'no_active_sender_terminal'
    && msg.length > 0
    && msg !== '1';
  if (!ok) {
    throw new Error(`探针断言失败：${JSON.stringify(res)}`);
  }
  return {
    name: 'bot-send-probe-polluted-env',
    ok: true,
    detail: `reason=${res.reason} definiteNotSent=true unconfirmed=false message=${msg}`,
  };
}

async function runAgentSendCleanEnvCheck() {
  const probeScript = [
    "import { createOrcaHostAdapter } from './packages/server/src/host-wakeup.mjs';",
    "const res = await createOrcaHostAdapter().send({ sessionId: 'orca_session_id:00000000-0000-0000-0000-000000000000', text: 'probe' });",
    'console.log(JSON.stringify({ res }));',
  ].join('\n');
  const { res } = await runPollutedNodeProbe(probeScript);
  const text = `${res?.reason ?? ''} ${res?.message ?? ''}`;
  const isNoSenderTerminal = /no_active_sender_terminal/i.test(text);
  const isAgentUnknown = /agent_unknown|unknown|not found|不在|不存在/i.test(text);
  if (res?.ok !== false || isNoSenderTerminal || !isAgentUnknown) {
    throw new Error(`独立环境 agent.send 通道异常：${JSON.stringify(res)}`);
  }
  return {
    name: 'agent-send-clean-env-no-sender-terminal',
    ok: true,
    detail: `reason=${res.reason} message=${res.message}`,
  };
}

async function runFrontendOutcomeCheck() {
  const { resolveSubmitOutcome } = await loadBundledModule('src/agents/companion-inline-error.jsx');
  const cases = [
    { label: 'unconfirmed-deliveryState', input: { deliveryState: 'notified_unconfirmed', message: '发送超时未确认', reason: 'timeout' } },
    { label: 'unconfirmed-flag', input: { unconfirmed: true, message: '未收到回执' } },
    { label: 'failed-not-sent', input: { ok: false, deliveryState: 'failed_not_sent', message: '目标不存在' } },
    { label: 'batch-delivery-failed', input: { batch: { status: 'delivery_failed', errorMessage: '投递失败' } } },
  ];
  for (const item of cases) {
    const out = resolveSubmitOutcome(item.input);
    if (out.ok !== false || !out.message) {
      throw new Error(`前端状态判定异常 (${item.label})：${JSON.stringify(out)}`);
    }
  }
  return {
    name: 'frontend-outcome-rejects-unconfirmed-and-failed',
    ok: true,
    detail: `${cases.length} 类非成功态均判定 ok=false 并透出可读错误`,
  };
}

async function main() {
  const sha = readGitSha(false);
  const shortSha = readGitSha(true);
  const receiptPath = path.join('/tmp', `miyoo-verify-receipt-${shortSha}.json`);
  const checks = [];
  for (const runner of [
    { name: 'server-boot-polluted-env', fn: runServerBootCheck },
    { name: 'bot-home-chat-resolve-polluted-env', fn: runBotHomeChatResolveCheck },
    { name: 'bot-send-probe-polluted-env', fn: runBotSendProbeCheck },
    { name: 'agent-send-clean-env-no-sender-terminal', fn: runAgentSendCleanEnvCheck },
    { name: 'frontend-outcome-rejects-unconfirmed-and-failed', fn: runFrontendOutcomeCheck },
  ]) {
    try {
      checks.push(await runner.fn());
    } catch (error) {
      checks.push({
        name: runner.name,
        ok: false,
        detail: error instanceof Error ? error.message : String(error),
      });
    }
  }
  const passed = checks.every(c => c.ok);
  const receipt = {
    passed,
    sha,
    timestamp: new Date().toISOString(),
    checks,
  };
  await writeFile(receiptPath, `${JSON.stringify(receipt, null, 2)}\n`, 'utf8');
  console.log(`verify:runtime ${passed ? 'PASS' : 'FAIL'} receipt=${receiptPath}`);
  for (const c of checks) {
    console.log(`- [${c.ok ? 'PASS' : 'FAIL'}] ${c.name}: ${c.detail}`);
  }
  if (!passed) process.exit(1);
}

await main();
