// @ts-check
/**
 * 快照冻结阶段在业务页 iframe 内的资源直连补全（页面级缓存，全部不带 Cookie 跨域直连）。
 * 读不到的资源由调用方登记占位，交给画布宿主经受控端点补全。
 */

import { fontMimeFor, MAX_SNAPSHOT_FONT_BYTES } from '@miyoo/schema/snapshot-css';
import { settleBrowserPromise } from './browser-errors.js';

export { fontMimeFor };
export const DIRECT_FETCH_TIMEOUT_MS = 1500;
export const MAX_DIRECT_FONT_BYTES = MAX_SNAPSHOT_FONT_BYTES;
export const MAX_IMAGE_DIM = 1200;
export const LOCAL_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  '127.0.0.1',
  '0.0.0.0',
  '::1',
  '[::1]',
]);
const MAX_CSS_CHARS = 2 * 1024 * 1024;
const MAX_SNAPSHOT_SIDE = 2400;
const MAX_SNAPSHOT_PIXELS = 4 * 1024 * 1024;
const MAX_CACHE_ENTRIES = 96;

export function currentPageOrigin() {
  try {
    return typeof location !== 'undefined' && typeof location.origin === 'string' ? location.origin : '';
  } catch {
    return '';
  }
}

/** @param {unknown} hostname */
export function isLoopbackHostname(hostname) {
  if (typeof hostname !== 'string' || !hostname) return false;
  const host = hostname.toLowerCase().replace(/\.+$/, '');
  return LOCAL_HOSTNAMES.has(host) || host.endsWith('.localhost');
}

/**
 * @param {string} host
 * @param {string | null | undefined} canvasOrigin
 */
function isSameCustomBaseDomain(host, canvasOrigin) {
  if (!host || typeof canvasOrigin !== 'string' || !canvasOrigin) return false;
  let baseHost;
  try {
    baseHost = new URL(canvasOrigin).hostname.toLowerCase().replace(/\.+$/, '');
  } catch {
    return false;
  }
  if (!baseHost || LOCAL_HOSTNAMES.has(baseHost) || baseHost === 'miyoo.localhost') return false;
  return host === baseHost || host.endsWith('.' + baseHost);
}

/**
 * 判断一个 URL 是否为允许经画布服务端受控外链代理（/api/snapshot-image 或 /api/snapshot-asset）拉取的跨域资源。
 * @param {unknown} raw
 * @param {string} pageHref
 * @param {string} pageOrigin
 * @param {string | null} [canvasOrigin]
 * @returns {string | null}
 */
export function shouldProxyExternalUrl(raw, pageHref, pageOrigin, canvasOrigin = null) {
  if (typeof raw !== 'string' || !raw || raw.startsWith('data:') || raw.startsWith('blob:') || raw.startsWith('#')) {
    return null;
  }
  let parsed;
  try {
    parsed = new URL(raw, pageHref);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  if (parsed.username || parsed.password) return null;
  if (pageOrigin && parsed.origin === pageOrigin) return null;
  const host = parsed.hostname.toLowerCase().replace(/\.+$/, '');
  if (!host || LOCAL_HOSTNAMES.has(host)) {
    return null;
  }
  if (isSameCustomBaseDomain(host, canvasOrigin)) {
    return parsed.href;
  }
  if (host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    return null;
  }
  return parsed.href;
}

/**
 * @param {string} href
 * @param {string} pageOrigin
 */
function resolveLoopbackSameOriginFallback(href, pageOrigin) {
  if (!pageOrigin || typeof pageOrigin !== 'string' || pageOrigin === 'null') return null;
  let parsed;
  try {
    parsed = new URL(href);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  if (parsed.origin === pageOrigin) return null;
  if (!isLoopbackHostname(parsed.hostname)) return null;
  const relativePath = parsed.pathname + parsed.search;
  try {
    return { relativePath, baseHref: new URL(relativePath, pageOrigin).href };
  } catch {
    return null;
  }
}

/**
 * 元素矩形是否与视口相交（首屏判定）。
 * @param {{ width: number, height: number, top: number, right: number, bottom: number, left: number } | null | undefined} rect
 * @param {number} width
 * @param {number} height
 */
export function isRectInViewport(rect, width, height) {
  if (!rect) return false;
  return rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.right > 0 && rect.top < height && rect.left < width;
}

/**
 * 输出倍率：请求 1～2，最长边 ≤ 2400、总像素 ≤ 4M。
 * @param {number} width
 * @param {number} height
 * @param {number} requested
 */
export function resolveSnapshotScale(width, height, requested) {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const wanted = Number.isFinite(requested) ? Math.min(2, Math.max(1, requested)) : 1;
  return Math.min(wanted, MAX_SNAPSHOT_SIDE / Math.max(w, h), Math.sqrt(MAX_SNAPSHOT_PIXELS / (w * h)));
}

/**
 * 图片按「显示尺寸 × 2」缩放（最长边上限 1200，不放大）。
 * @param {number} naturalW
 * @param {number} naturalH
 * @param {number} displayW
 * @param {number} displayH
 */
export function imageTargetSize(naturalW, naturalH, displayW, displayH) {
  if (!naturalW || !naturalH) return null;
  const displayLong = Math.max(displayW || 0, displayH || 0);
  const targetLong = Math.min(MAX_IMAGE_DIM, displayLong > 0 ? Math.ceil(displayLong * 2) : MAX_IMAGE_DIM);
  const scale = Math.min(1, targetLong / Math.max(naturalW, naturalH));
  return { width: Math.max(1, Math.round(naturalW * scale)), height: Math.max(1, Math.round(naturalH * scale)) };
}

/**
 * @template T
 * @param {Promise<T>} promise
 * @param {number} ms
 * @returns {Promise<T | null>}
 */
function withTimeout(promise, ms) {
  /** @type {any} */
  let timer;
  return Promise.race([
    promise,
    new Promise(/** @param {(value: null) => void} resolve */ resolve => { timer = setTimeout(() => resolve(null), Math.max(0, ms)); }),
  ]).finally(() => clearTimeout(timer));
}

/**
 * @template T
 * @param {Map<string, Promise<T | null>>} cache
 * @param {string} key
 * @param {() => Promise<T | null>} factory
 * @returns {Promise<T | null>}
 */
function remember(cache, key, factory) {
  const existing = cache.get(key);
  if (existing) return existing;
  const promise = settleBrowserPromise(Promise.resolve().then(factory), null);
  cache.set(key, promise);
  while (cache.size > MAX_CACHE_ENTRIES) {
    const firstKey = cache.keys().next().value;
    if (firstKey !== undefined) cache.delete(firstKey);
  }
  return promise;
}

/**
 * @param {Blob} blob
 * @returns {Promise<string | null>}
 */
function blobToDataUrl(blob) {
  return new Promise(resolve => {
    try {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    } catch {
      resolve(null);
    }
  });
}

/**
 * 页面级资源直连器：同一 URL 只请求一次（Promise 缓存），每次冻结按预算超时，不中断底层请求。
 * @param {{ fetchImpl?: (...args: any[]) => Promise<any> }} [options]
 */
export function createSnapshotAssetFetcher({ fetchImpl = (/** @type {any[]} */ ...args) => /** @type {any} */ (fetch)(...args) } = {}) {
  /** @type {Map<string, Promise<{ text: string, baseHref: string } | null>>} */
  const cssCache = new Map();
  /** @type {Map<string, Promise<{ dataUrl?: string, tooBig?: boolean } | null>>} */
  const fontCache = new Map();
  /** @type {Map<string, Promise<Blob | null>>} */
  const imageCache = new Map();
  /** @type {RequestInit} */
  const corsInit = { mode: 'cors', credentials: 'omit' };

  /** @param {string} href */
  function loadCssEntry(href) {
    return remember(cssCache, href, async () => {
      try {
        const response = await fetchImpl(href, corsInit);
        if (response?.ok) {
          const type = (response.headers?.get?.('content-type') || '').toLowerCase();
          if (!type || type.includes('text/css') || type.includes('text/plain')) {
            const text = await response.text();
            if (typeof text === 'string' && text.length <= MAX_CSS_CHARS) {
              return { text, baseHref: href };
            }
          }
        }
      } catch {
        // 跨域无 CORS 或直连失败时继续检查是否允许本机回环同源回退。
      }
      const fallback = resolveLoopbackSameOriginFallback(href, currentPageOrigin());
      if (!fallback) return null;
      try {
        const fallbackRes = await fetchImpl(fallback.relativePath, { credentials: 'same-origin' });
        if (!fallbackRes?.ok) return null;
        const fallbackType = (fallbackRes.headers?.get?.('content-type') || '').toLowerCase();
        if (!fallbackType.includes('text/css')) return null;
        const text = await fallbackRes.text();
        return typeof text === 'string' && text.length <= MAX_CSS_CHARS
          ? { text, baseHref: fallback.baseHref }
          : null;
      } catch {
        return null;
      }
    });
  }

  /**
   * @param {string} href
   * @param {number} [budgetMs]
   */
  function fetchCssEntry(href, budgetMs = DIRECT_FETCH_TIMEOUT_MS) {
    return withTimeout(loadCssEntry(href), Math.min(DIRECT_FETCH_TIMEOUT_MS, budgetMs));
  }

  /**
   * @param {string} href
   * @param {number} [budgetMs]
   */
  function fetchCss(href, budgetMs = DIRECT_FETCH_TIMEOUT_MS) {
    return fetchCssEntry(href, budgetMs).then(entry => (entry ? entry.text : null));
  }

  /**
   * 返回 { dataUrl } / { tooBig: true } / null。
   * @param {string} url
   * @param {{ sameOrigin?: boolean, budgetMs?: number }} [options]
   */
  function fetchFont(url, { sameOrigin = false, budgetMs = DIRECT_FETCH_TIMEOUT_MS } = {}) {
    const pending = remember(fontCache, url, async () => {
      const response = await fetchImpl(url, sameOrigin ? { credentials: 'same-origin' } : corsInit);
      if (!response?.ok) return null;
      const declared = Number(response.headers?.get?.('content-length'));
      if (Number.isFinite(declared) && declared > MAX_DIRECT_FONT_BYTES) return { tooBig: true };
      const mime = fontMimeFor(url, response.headers?.get?.('content-type'));
      if (!mime) return null;
      const buffer = await response.arrayBuffer();
      if (!buffer || buffer.byteLength === 0) return null;
      if (buffer.byteLength > MAX_DIRECT_FONT_BYTES) return { tooBig: true };
      const dataUrl = await blobToDataUrl(new Blob([buffer], { type: mime }));
      return dataUrl ? { dataUrl } : null;
    });
    return withTimeout(pending, Math.min(DIRECT_FETCH_TIMEOUT_MS, budgetMs));
  }

  /**
   * 跨域图片 CORS 直连后按显示尺寸 × 2 缩放为 WebP data URL；失败返回 null。
   * @param {string} url
   * @param {{ displayW?: number, displayH?: number, budgetMs?: number }} [options]
   */
  function fetchImage(url, { displayW = 0, displayH = 0, budgetMs = DIRECT_FETCH_TIMEOUT_MS } = {}) {
    const pendingBlob = remember(imageCache, url, async () => {
      const response = await fetchImpl(url, corsInit);
      if (!response?.ok) return null;
      const blob = await response.blob();
      return blob && blob.size > 0 && /^image\//i.test(blob.type || 'image/') ? blob : null;
    });
    return withTimeout(settleBrowserPromise(pendingBlob.then(async blob => {
      if (!blob || typeof createImageBitmap !== 'function') return null;
      const bitmap = await createImageBitmap(blob);
      try {
        const size = imageTargetSize(bitmap.width, bitmap.height, displayW, displayH);
        if (!size) return null;
        const canvas = document.createElement('canvas');
        canvas.width = size.width;
        canvas.height = size.height;
        canvas.getContext('2d')?.drawImage(bitmap, 0, 0, size.width, size.height);
        return canvas.toDataURL('image/webp', 0.85);
      } finally {
        bitmap.close?.();
      }
    }), null), Math.min(DIRECT_FETCH_TIMEOUT_MS, budgetMs));
  }

  return { fetchCss, fetchCssEntry, fetchFont, fetchImage };
}
