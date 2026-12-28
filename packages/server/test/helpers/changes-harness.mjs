import http from 'node:http';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { SCHEMA_VERSION } from '@miyoo/schema';
import { projectIdFor } from '../../src/project-location.mjs';

export async function setupIsolatedProject(t, { profileOverrides, annotations } = {}) {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'miyoo-changes-srv-')));
  const projectDir = path.join(root, 'repo');
  const descDir = path.join(projectDir, 'canvas');
  const miyooHome = path.join(root, 'miyoo-home');
  const projectId = projectIdFor(projectDir);
  const profileDir = path.join(miyooHome, 'projects', projectId);

  await mkdir(descDir, { recursive: true });
  await mkdir(profileDir, { recursive: true });

  await writeFile(path.join(descDir, 'canvas.json'), JSON.stringify({
    schema: SCHEMA_VERSION,
    title: '测试修改单项目',
    scenes: [
      {
        id: 'home',
        title: '首页',
        source: { kind: 'url', service: 'shop-web', path: '/' },
      },
      {
        id: 'cart',
        title: '购物车',
        source: { kind: 'url', service: 'cart-web', path: '/cart' },
      },
    ],
  }, null, 2));

  if (annotations) {
    await writeFile(path.join(descDir, 'annotations.json'), JSON.stringify({
      schema: SCHEMA_VERSION,
      items: annotations,
    }, null, 2));
  }

  if (profileOverrides !== null) {
    await writeFile(path.join(profileDir, 'profile.json'), JSON.stringify({
      schema: SCHEMA_VERSION,
      id: projectId,
      name: '测试商城',
      services: [
        { id: 'shop-web', origin: 'http://127.0.0.1:4173' },
        { id: 'cart-web', origin: 'http://127.0.0.1:4174' },
      ],
      'x-agent-bindings': {
        defaultAgent: {
          agentId: 'agent-shop',
          label: '商城前端 Agent',
          host: 'orca',
          sessionId: 'orca_session_id:11111111-2222-4333-8444-555555555555',
        },
        services: {
          'cart-web': {
            agentId: 'agent-cart',
            label: '购物车 Agent',
            host: 'orca',
            sessionId: 'orca_session_id:aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
          },
        },
      },
      ...profileOverrides,
    }, null, 2));
  }

  t.after(() => rm(root, { recursive: true, force: true }));
  return { root, projectDir, descDir, miyooHome, profileDir, projectId };
}

export function httpJson(origin, pathname, { method = 'GET', headers = {}, body, originHeader, hostHeader } = {}) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(origin);
    const resolvedOriginHeader = originHeader === undefined ? parsed.origin : originHeader;
    const basePath = parsed.pathname.replace(/\/$/, '');
    const reqHeaders = {
      Host: hostHeader ?? parsed.host,
      ...(resolvedOriginHeader !== null && method !== 'GET' ? { Origin: resolvedOriginHeader } : {}),
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...headers,
    };
    const req = http.request({
      host: '127.0.0.1',
      port: Number(parsed.port),
      path: basePath + pathname,
      method,
      headers: reqHeaders,
    }, res => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch { /* 非 JSON */ }
        resolve({ status: res.statusCode, json, text });
      });
    });
    req.on('error', reject);
    req.end(body !== undefined ? JSON.stringify(body) : undefined);
  });
}

export function trackApp(t, initialApp) {
  let current = initialApp;
  t.after(async () => {
    if (current) {
      current.server.closeAllConnections();
      await current.close();
      current = null;
    }
  });
  return {
    get: () => current,
    async replace(nextApp) {
      if (current) {
        current.server.closeAllConnections();
        await current.close();
      }
      current = nextApp;
      return current;
    },
  };
}
