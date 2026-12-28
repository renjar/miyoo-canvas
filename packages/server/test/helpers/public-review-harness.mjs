import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { buildBoardProxyOrigin, flatServiceSubdomainLabel } from '@miyoo/schema/board-subdomain';
import { start } from '../../src/server.mjs';
import { createHmac } from 'node:crypto';
import http from 'node:http';

export function rawReq(port, { method = 'GET', path: reqPath, headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: reqPath, headers }, res => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => resolve({
        status: res.statusCode,
        headers: res.headers,
        body: Buffer.concat(chunks).toString('utf8'),
      }));
    });
    req.on('error', reject);
    if (body !== null) req.write(body);
    req.end();
  });
}

export function cookiePairHeader(setCookieHeaders) {
  const list = Array.isArray(setCookieHeaders) ? setCookieHeaders : (setCookieHeaders ? [setCookieHeaders] : []);
  return list.map(item => item.split(';', 1)[0]).join('; ');
}

export function deriveTestSigningKey(slug, projectConfig, globalSecret) {
  const material = [slug, projectConfig?.viewToken ?? '', projectConfig?.reviewToken ?? ''].join('\0');
  return createHmac('sha256', globalSecret).update(material, 'utf8').digest();
}

export function signTestPayload(key, payload) {
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = createHmac('sha256', key).update(body, 'utf8').digest('base64url');
  return `${body}.${sig}`;
}

export async function createPublicCredTestApp(t, { upstreamHandler, cloudProjectOverride = {}, rateLimits, identityStoreLimits } = {}) {
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'miyoo-ac-cred-'));
  t.after(() => rm(tmp, { recursive: true, force: true }));

  const upstream = http.createServer(upstreamHandler);
  await new Promise(resolve => upstream.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => upstream.close(resolve)));
  const upstreamOrigin = `http://127.0.0.1:${upstream.address().port}`;

  const projectDir = path.join(tmp, 'proj');
  const descDir = path.join(projectDir, 'canvas');
  await mkdir(descDir, { recursive: true });
  await writeFile(path.join(descDir, 'canvas.json'), JSON.stringify({
    schema: 'miyoo/0',
    title: 'Credential Firewall Demo',
    identities: [
      { id: 'vip', name: 'VIP 测试号', description: '内部备注不应外泄', isDefault: true },
      { id: 'guest', name: '访客默认号' },
    ],
    scenes: [
      { id: 'home', title: 'Home', source: { kind: 'url', service: 'shop', path: '/home' } },
      { id: 'vip-board', title: 'VIP Board', source: { kind: 'url', service: 'shop', path: '/vip' }, data: { identity: 'vip' } },
    ],
  }, null, 2));

  const sessionSecret = 'step2-session-secret-0123456789abcdef';
  const baseProject = {
    projectDir,
    viewToken: 'view-tok-step2',
    reviewToken: 'review-tok-step2',
    identities: {
      vip: {
        cookies: { sid: 'SEED_VIP' },
        headers: { Authorization: 'Bearer VIP_SEED_BEARER', 'X-Tenant': 'staging-vip' },
      },
      guest: {
        cookies: { sid: 'SEED_GUEST' },
        headers: { Authorization: 'Bearer GUEST_SEED_BEARER' },
      },
    },
    upstreams: {
      shop: {
        type: 'remote',
        target: upstreamOrigin,
        writePolicy: 'allow-all',
        credentialMode: 'scenario-only',
        defaultIdentity: 'guest',
        allowPrivateTarget: true,
        headers: { 'X-Staging-Bypass-Token': 'waf-bypass-secret-999' },
        ...(cloudProjectOverride.shopUpstream ?? {}),
      },
    },
    ...(cloudProjectOverride.project ?? {}),
  };

  const app = await start({
    port: 0,
    lock: false,
    miyooHome: path.join(tmp, 'home'),
    serverMode: 'public-review',
    baseDomain: 'canvas.example.com',
    publicProtocol: 'https',
    rateLimits,
    identityStoreLimits,
    cloudConfig: {
      sessionSecret,
      projects: { demo: baseProject },
    },
  });
  t.after(() => app.close());

  const mainHost = 'canvas.example.com';
  const mainOrigin = 'https://canvas.example.com';
  const svcHost = `${flatServiceSubdomainLabel('shop', 'demo')}.canvas.example.com`;
  const svcOrigin = `https://${svcHost}`;
  const boardOrigin = buildBoardProxyOrigin(svcOrigin, 'vip-board');
  const boardHost = new URL(boardOrigin).host;

  const login = async token => {
    const res = await rawReq(app.port, {
      method: 'POST',
      path: '/demo/api/auth',
      headers: { Host: mainHost, Origin: mainOrigin, 'Sec-Fetch-Site': 'same-origin', 'Content-Type': 'application/json' },
      body: JSON.stringify({ token }),
    });
    assert.equal(res.status, 200);
    return cookiePairHeader(res.headers['set-cookie']);
  };

  // 触发项目加载，确保 b-- flatBoardRoutes 建立索引
  const bootCookie = await login('view-tok-step2');
  const bootCanvas = await rawReq(app.port, { path: '/demo/api/canvas', headers: { Host: mainHost, Cookie: bootCookie } });
  assert.equal(bootCanvas.status, 200);

  return { app, tmp, projectDir, sessionSecret, mainHost, mainOrigin, svcHost, svcOrigin, boardHost, boardOrigin, login };
}

export function openWsUpgrade(port, { path: reqPath = '/ws', headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1',
      port,
      method: 'GET',
      path: reqPath,
      headers: {
        Connection: 'Upgrade',
        Upgrade: 'websocket',
        'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==',
        'Sec-WebSocket-Version': '13',
        ...headers,
      },
    });
    req.on('response', res => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => resolve({
        kind: 'response',
        status: res.statusCode,
        headers: res.headers,
        body: Buffer.concat(chunks).toString('utf8'),
      }));
    });
    req.on('upgrade', (res, socket, head) => resolve({ kind: 'upgrade', status: res.statusCode, res, socket, head }));
    req.on('error', reject);
    req.end();
  });
}

export function createFakeDom({ readyState = 'complete', hasBody = true } = {}) {
  const listeners = new Map();
  const makeNode = (tagName = 'div') => {
    const attrs = new Map();
    const children = [];
    const styleMap = new Map();
    const node = {
      tagName: tagName.toUpperCase(),
      localName: tagName.toLowerCase(),
      textContent: '',
      children,
      parentNode: null,
      style: {
        setProperty(k, v) { styleMap.set(k, v); },
        getPropertyValue(k) { return styleMap.get(k) ?? ''; },
        get display() { return styleMap.get('display') ?? ''; },
        set display(v) { styleMap.set('display', v); },
      },
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
      hasAttribute(k) { return attrs.has(k); },
      removeAttribute(k) { attrs.delete(k); },
      appendChild(child) {
        child.parentNode = node;
        children.push(child);
        return child;
      },
      remove() {
        if (!node.parentNode) return;
        const idx = node.parentNode.children.indexOf(node);
        if (idx >= 0) node.parentNode.children.splice(idx, 1);
        node.parentNode = null;
      },
      querySelectorByAttr(attr) {
        if (attrs.has(attr)) return node;
        for (const child of children) {
          const hit = child.querySelectorByAttr(attr);
          if (hit) return hit;
        }
        return null;
      },
    };
    return node;
  };
  const documentElement = makeNode('html');
  const body = hasBody ? makeNode('body') : null;
  if (body) documentElement.appendChild(body);
  return {
    readyState,
    documentElement,
    body,
    createElement: tag => makeNode(tag),
    addEventListener(type, fn, capture = false) {
      const key = `${type}:${Boolean(capture)}`;
      if (!listeners.has(key)) listeners.set(key, []);
      listeners.get(key).push(fn);
    },
    removeEventListener(type, fn, capture = false) {
      const key = `${type}:${Boolean(capture)}`;
      const list = listeners.get(key);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    },
    dispatch(type, event, capture = false) {
      const key = `${type}:${Boolean(capture)}`;
      for (const fn of [...(listeners.get(key) ?? [])]) fn(event);
    },
    findBanner() {
      return documentElement.querySelectorByAttr('data-miyoo-phishing-banner');
    },
    findToast() {
      return documentElement.querySelectorByAttr('data-miyoo-phishing-toast');
    },
    listenerCount() {
      let total = 0;
      for (const list of listeners.values()) total += list.length;
      return total;
    },
  };
}
