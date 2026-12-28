import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { logMcpStderr, redactMcpLogText } from '../src/stderr-log.mjs';

const stderrLogModulePath = fileURLToPath(new URL('../src/stderr-log.mjs', import.meta.url));
const fastpathModulePath = fileURLToPath(new URL('../src/fastpath-client.mjs', import.meta.url));

test('redactMcpLogText 脱敏 URL 凭据、JWT、Known Token、Bearer 与敏感键值对', () => {
  const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U';
  const ghToken = 'ghp_1234567890abcdefghij1234567890';
  const raw = [
    'url=https://admin:topsecret@example.com/api',
    `jwt=${jwt}`,
    `gh=${ghToken}`,
    'Authorization: Bearer abcdef1234567890',
    'api_key=sk_live_verysecret123',
    'password="my-password-123"',
    'normalField=hello',
  ].join(' ');

  const redacted = redactMcpLogText(raw);
  assert.doesNotMatch(redacted, /topsecret/);
  assert.doesNotMatch(redacted, /dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U/);
  assert.doesNotMatch(redacted, new RegExp(ghToken));
  assert.doesNotMatch(redacted, /abcdef1234567890/);
  assert.doesNotMatch(redacted, /sk_live_verysecret123/);
  assert.doesNotMatch(redacted, /my-password-123/);
  assert.match(redacted, /:\/\/\*\*\*:\*\*\*@example\.com/);
  assert.match(redacted, /\[REDACTED_JWT\]/);
  assert.match(redacted, /Bearer \[REDACTED\]/);
  assert.match(redacted, /normalField=hello/);
});

test('logMcpStderr 物理锁死仅写入 stderr，绝不触碰 stdout（含真实子进程验证）', () => {
  const stdoutWrites = [];
  const stderrWrites = [];
  const origStdoutWrite = process.stdout.write;
  const origStderrWrite = process.stderr.write;
  process.stdout.write = (chunk) => {
    stdoutWrites.push(String(chunk));
    return true;
  };
  process.stderr.write = (chunk) => {
    stderrWrites.push(String(chunk));
    return true;
  };
  try {
    logMcpStderr('心跳同步失败', new Error('token=secret_value_abc https://u:p@host/x'));
    logMcpStderr('纯消息日志');
  } finally {
    process.stdout.write = origStdoutWrite;
    process.stderr.write = origStderrWrite;
  }

  assert.equal(stdoutWrites.length, 0);
  assert.equal(stderrWrites.length, 2);
  assert.match(stderrWrites[0], /^\[miyoo-mcp\] 心跳同步失败: /);
  assert.doesNotMatch(stderrWrites[0], /secret_value_abc/);
  assert.doesNotMatch(stderrWrites[0], /u:p@host/);
  assert.equal(stderrWrites[1], '[miyoo-mcp] 纯消息日志\n');

  // 真实子进程验证 stdout 帧流纯净
  const child = execFileSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `import { logMcpStderr } from ${JSON.stringify(stderrLogModulePath)}; logMcpStderr('子进程诊断', new Error('password=hidden_pw'));`,
    ],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  );
  assert.equal(child, '');
});

test('callMcpFastpath 遇注册异常仅写 stderr 且不污染 stdout（真实子进程验证）', () => {
  const script = `
    import { callMcpFastpath } from ${JSON.stringify(fastpathModulePath)};
    const res = await callMcpFastpath(
      { op: 'ping' },
      {
        origin: new URL('http://127.0.0.1:65530'),
        project: '/nonexistent-miyoo-fastpath-test-dir',
        registeredAgentId: 'agent-1',
        getLeaseToken: () => null,
        ensureRegistered: async () => {
          throw new Error('register boom token=leak_token_999');
        },
      },
    );
    if (res.hit !== false || res.reason !== 'offline') {
      process.stderr.write('unexpected-result:' + JSON.stringify(res));
      process.exit(2);
    }
  `;
  const res = spawnSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      script,
    ],
    { encoding: 'utf8' },
  );
  assert.equal(res.status, 0, res.stderr);
  assert.equal(res.stdout, '');
  assert.match(res.stderr, /\[miyoo-mcp\] fastpath 注册续期失败/);
  assert.doesNotMatch(res.stderr, /leak_token_999/);
});
