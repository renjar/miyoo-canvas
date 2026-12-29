import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

export const mcpServerPath = fileURLToPath(new URL('../../src/server.mjs', import.meta.url));
export const schemaV0Fixture = new URL('../../../server/test/fixtures/schema-v0/', import.meta.url);

export function cleanAnonEnv() {
  const next = { ...process.env };
  delete next.MIYOO_AGENT_ID;
  delete next.MIYOO_ORCA_SESSION_ID;
  delete next.ORCA_AGENT_SESSION_ID;
  delete next.ORCA_SESSION_ID;
  return next;
}

export function launch(t, cli, env = cleanAnonEnv()) {
  const child = spawn(process.execPath, [mcpServerPath, ...cli], { env, stdio: ['pipe', 'pipe', 'pipe'] });
  const exited = once(child, 'exit');
  const pending = new Map();
  let serial = 0;
  let stderr = '';
  child.stderr.on('data', chunk => { stderr += chunk; });
  child.on('exit', code => {
    for (const { reject } of pending.values()) reject(new Error('MCP 退出 ' + code + ' ' + stderr));
    pending.clear();
  });
  createInterface({ input: child.stdout }).on('line', line => {
    const packet = JSON.parse(line);
    const reply = pending.get(packet.id);
    assert.ok(reply, '收到未请求的 MCP 响应');
    pending.delete(packet.id);
    reply.resolve(packet);
  });
  t.after(async () => {
    child.stdin.end();
    const [code] = await exited;
    assert.equal(code, 0, stderr);
  });
  async function rpc(method, params, badJson = false) {
    const id = badJson ? null : ++serial;
    const packet = { jsonrpc: '2.0', method, params, id };
    const result = new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
    child.stdin.write((badJson ? '{' : JSON.stringify(packet)) + '\n');
    return result;
  }
  async function tool(name, args, { fail = false, raw = false } = {}) {
    const { result, error } = await rpc('tools/call', { name, arguments: args });
    assert.equal(error, undefined);
    assert.equal(Boolean(result.isError), fail, result.content[0].text);
    const text = result.content[0].text;
    if (fail || raw) return text;
    return JSON.parse(text);
  }
  return { rpc, tool, notification: method => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method }) + '\n') };
}

export async function eventReader(response) {
  const iterator = response.body.pipeThrough(new TextDecoderStream())[Symbol.asyncIterator]();
  let buffer = '';
  return async function nextPresence() {
    for (;;) {
      while (!buffer.includes('\n\n')) {
        const { done, value } = await iterator.next();
        assert.ok(!done, 'SSE 提前关闭');
        buffer += value;
      }
      const at = buffer.indexOf('\n\n');
      const message = buffer.slice(0, at);
      buffer = buffer.slice(at + 2);
      if (message.startsWith('event: presence\n')) return JSON.parse(message.split('data: ')[1]).agents;
    }
  };
}
