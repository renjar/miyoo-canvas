// @ts-check
import { BRIDGE_COMMANDS, BRIDGE_PAGE_TYPES } from '@miyoo/schema/bridge-messages';
import {
  MAX_ANCHOR_TRAIL_STEPS,
  normalizeAnchorRouteKey,
  normalizeElementAnchor,
  sanitizeAnchorRoute,
} from '@miyoo/schema/element-anchor';
import {
  buildSafeSelector,
  compactSemanticClasses,
  cssEscape,
  dispatchSyntheticClick,
  extractFrameworkSourceHint,
  getNormalizedNodeText,
  safeQueryAll,
  scheduleAsyncCropCapture,
} from './anchor-fingerprint.js';
import { installReplayWriteGuard } from './replay-write-guard.js';

export {
  buildSafeSelector,
  compactSemanticClasses,
  extractFrameworkSourceHint,
  installReplayWriteGuard,
  scheduleAsyncCropCapture,
};

/**
 * @param {import('./bridge-env.d.ts').BridgeEnv} env
 * @param {import('./bridge-env.d.ts').BridgeState} state
 * @param {Record<string, any>} [deps]
 */
export function createAnchorReplayModule(env, state, deps = {}) {
  const { wait, cleanURL, boardId } = env;
  const {
    signal,
    find,
    visible,
    point,
    isUnsafeReplayTarget,
    scheduleAnchors,
    presentationOf,
    classifyStackNavigation,
    updatePage,
    getNestedFrames,
    nestedRequest,
  } = deps;

  /** @param {any} step */
  function pushTrailStep(step) {
    if (!Array.isArray(state.trail)) state.trail = [];
    const last = state.trail[state.trail.length - 1];
    if (
      last
      && last.kind === step.kind
      && last.route === step.route
      && last.target?.css === step.target?.css
    ) {
      return;
    }
    state.trail.push(step);
    if (state.trail.length > MAX_ANCHOR_TRAIL_STEPS) {
      state.trail = state.trail.slice(-MAX_ANCHOR_TRAIL_STEPS);
    }
  }

  const routeKey = normalizeAnchorRouteKey;
  /** @param {Element | null | undefined} node */
  const isVisibleNode = node => Boolean(node && (!visible || visible(node)));

  /**
   * @param {string | undefined} prevRoute
   * @param {string | undefined} nextRoute
   * @param {any} [meta]
   */
  function recordRouteTransition(prevRoute, nextRoute, meta = null) {
    const cleanNext = sanitizeAnchorRoute(nextRoute ?? cleanURL());
    if (prevRoute === cleanNext && !meta?.target && !meta?.overlay) return;
    const pending = state.pendingClick && (Date.now() - state.pendingClick.ts < 500) ? state.pendingClick : null;
    const target = meta?.target ?? pending?.target ?? null;
    const overlay = meta?.overlay ?? null;
    const last = Array.isArray(state.trail) ? state.trail[state.trail.length - 1] : null;
    if (last && last.kind === 'navigate' && routeKey(last.route) === routeKey(cleanNext)) {
      if (target && !last.target) { last.target = target; last.replayable = true; }
      if (overlay && !last.overlay) last.overlay = overlay;
      return;
    }
    if (prevRoute === cleanNext) return;
    pushTrailStep({
      kind: 'navigate',
      route: cleanNext,
      target,
      ...(overlay ? { overlay } : {}),
      replayable: Boolean(target),
      ts: Date.now(),
    });
  }

  const GENERIC_PRIMITIVE_CLASS_RE = /^(?:icon|lucide(?:-|$)|astryx-(?:icon|button|text|input|field|heading|surface|dialog|popover))$/i;

  /**
   * @param {any} anchor
   * @param {{ allowHidden?: boolean }} [options]
   * @returns {Element | null}
   */
  function resolveByFingerprint(anchor, { allowHidden = true } = {}) {
    const elem = anchor.element ?? {};
    const target = anchor.target ?? {};
    const expectedTag = elem.tag || target.tag ? String(elem.tag || target.tag).toUpperCase() : null;
    const labelText = (elem.ariaLabel || elem.text || target.text || '').trim().replace(/\s+/g, ' ');
    /** @type {Element | null} */
    let hiddenFallback = null;
    /** @param {Element[]} pool */
    const matchText = pool => {
      if (!labelText) return null;
      const exact = pool.filter(node => getNormalizedNodeText(node) === labelText);
      if (exact.length === 1) return exact[0];
      const includes = pool.filter(node => {
        const t = getNormalizedNodeText(node);
        return t && (t.includes(labelText) || labelText.includes(t));
      });
      return includes.length === 1 ? includes[0] : null;
    };
    /** @param {Element[]} pool */
    const pickFromPool = pool => {
      if (!pool.length) return null;
      if (pool.length === 1) return pool[0];
      const byText = matchText(pool);
      if (byText) return byText;
      if (Number.isInteger(elem.nthOfType) && elem.nthOfType > 0) {
        const byNth = pool.filter(node => {
          const sibs = [...(node?.parentElement?.children ?? [])].filter(s => s.tagName === node.tagName);
          return sibs.indexOf(node) + 1 === elem.nthOfType;
        });
        if (byNth.length === 1) return byNth[0];
      }
      return null;
    };
    /** @param {Element[]} nodes */
    const pickBest = nodes => {
      if (!nodes.length) return null;
      const tagFiltered = expectedTag ? nodes.filter(node => !node?.tagName || node.tagName.toUpperCase() === expectedTag) : nodes;
      const pool = tagFiltered.length ? tagFiltered : nodes;
      const visPool = pool.filter(isVisibleNode);
      const visMatch = pickFromPool(visPool);
      if (visMatch) return visMatch;
      const hiddenMatch = pickFromPool(pool);
      if (hiddenMatch) hiddenFallback ??= hiddenMatch;
      return null;
    };

    if (elem.testId) {
      const matched = pickBest(safeQueryAll(`[data-testid="${cssEscape(elem.testId)}"]`));
      if (matched) return matched;
    }
    const candidates = [elem.selector, target.css, elem.fallbackSelector].filter(s => typeof s === 'string' && s.trim());
    for (const sel of candidates) {
      const hits = safeQueryAll(sel);
      if (hits.length >= 1) {
        const matched = pickBest(hits);
        if (matched) return matched;
      } else {
        try {
          const single = document.querySelector?.(sel);
          if (single && (!expectedTag || !single.tagName || single.tagName.toUpperCase() === expectedTag)) {
            if (isVisibleNode(single)) return single;
            hiddenFallback ??= single;
          }
        } catch { /* Shadow DOM or invalid selector fallback */ }
      }
    }
    if (Array.isArray(elem.semanticClasses) && elem.semanticClasses.length && expectedTag) {
      const usableClasses = labelText
        ? elem.semanticClasses
        : elem.semanticClasses.filter((/** @type {string} */ c) => c && !GENERIC_PRIMITIVE_CLASS_RE.test(c));
      if (usableClasses.length) {
        const clsSel = `${expectedTag.toLowerCase()}${usableClasses.map((/** @type {string} */ c) => '.' + cssEscape(c)).join('')}`;
        const matched = pickBest(safeQueryAll(clsSel));
        if (matched) return matched;
      }
    }
    if (labelText && expectedTag && typeof document.getElementsByTagName === 'function') {
      const all = [...document.getElementsByTagName(expectedTag)];
      const visMatched = all.filter(node => isVisibleNode(node) && getNormalizedNodeText(node) === labelText);
      if (visMatched.length === 1) return visMatched[0];
      const anyMatched = all.filter(node => getNormalizedNodeText(node) === labelText);
      if (anyMatched.length === 1) hiddenFallback ??= anyMatched[0];
    }
    return allowHidden ? hiddenFallback : null;
  }

  /** @param {string} targetRoute */
  function resolveSafeNavigationUrl(targetRoute) {
    if (typeof targetRoute !== 'string' || !targetRoute.startsWith('/') || targetRoute.startsWith('//')) {
      return { skip: true, href: null, relative: '', hashOnly: false, hash: '' };
    }
    const hasRedacted = targetRoute.includes('[REDACTED]') || /%5BREDACTED%5D/i.test(targetRoute);
    let url;
    try {
      url = new URL(targetRoute, location.href);
    } catch {
      return { skip: true, href: null, relative: '', hashOnly: false, hash: '' };
    }
    if (url.origin !== location.origin) return { skip: true, href: null, relative: '', hashOnly: false, hash: '' };

    if (hasRedacted) {
      // 同路径保留当前会话参数，严禁跳往含 [REDACTED] 字面量的 URL
      if (url.pathname === location.pathname) {
        return { skip: true, href: null, relative: '', hashOnly: false, hash: '' };
      }
      for (const [k, v] of [...url.searchParams.entries()]) {
        if (String(v).includes('[REDACTED]')) url.searchParams.delete(k);
      }
      if (url.hash && url.hash.includes('[REDACTED]')) url.hash = '';
    }
    try {
      const liveUrl = new URL(location.href);
      const liveTheme = liveUrl.searchParams.get('theme');
      if ((liveTheme === 'light' || liveTheme === 'dark') && url.searchParams.has('theme')) {
        url.searchParams.set('theme', liveTheme);
      }
    } catch { /* ignore */ }
    const hashOnly = url.pathname === location.pathname && url.search === location.search && url.hash !== location.hash;
    return { skip: false, href: url.href, relative: url.pathname + url.search + url.hash, hashOnly, hash: url.hash };
  }

  /**
   * @param {any} anchor
   * @param {string} currentRoute
   */
  function resolveNextStepRoute(anchor, currentRoute) {
    const normalizedCurrent = routeKey(currentRoute);
    const targetRoute = anchor.topology?.route ? sanitizeAnchorRoute(anchor.topology.route) : '';
    const targetKey = routeKey(targetRoute);
    if (targetKey && normalizedCurrent === targetKey) return '';
    /** @type {string[]} */
    const chain = [];
    /** @type {string[]} */
    const keys = [];
    /** @param {string | null | undefined} rawRoute */
    const appendUnique = rawRoute => {
      const route = rawRoute ? sanitizeAnchorRoute(rawRoute) : '';
      const key = routeKey(route);
      if (!key) return;
      const existingIdx = keys.indexOf(key);
      if (existingIdx >= 0) { chain.length = existingIdx + 1; keys.length = existingIdx + 1; chain[existingIdx] = route; }
      else { chain.push(route); keys.push(key); }
    };
    for (const step of anchor.trail ?? []) if (step?.kind === 'navigate') appendUnique(step.route);
    appendUnique(targetRoute);
    if (!chain.length) return '';
    const idx = normalizedCurrent ? keys.indexOf(normalizedCurrent) : -1;
    if (idx >= 0) return chain[idx + 1] ?? '';
    return keys[0] === normalizedCurrent ? (chain[1] ?? '') : chain[0];
  }

  /**
   * @param {any} anchor
   * @param {string} desiredRoute
   */
  function findRouteNavigationOpener(anchor, desiredRoute) {
    const desiredKey = routeKey(desiredRoute);
    if (!desiredKey) return null;
    for (const step of anchor.trail ?? []) {
      if (step?.kind === 'navigate' && step.target && routeKey(step.route) === desiredKey) {
        const el = resolveByFingerprint({ target: step.target, element: { selector: step.target.css, tag: step.target.tag, text: step.target.text, testId: step.target.testId } });
        if (isVisibleNode(el) && !isUnsafeReplayTarget?.(el)) return el;
      }
    }
    for (const link of safeQueryAll('a[href]')) {
      if (!isVisibleNode(link) || isUnsafeReplayTarget?.(link)) continue;
      try {
        const u = new URL(link.getAttribute('href') || '', location.href);
        if (u.origin === location.origin && routeKey(u.pathname + u.search + u.hash) === desiredKey) return link;
      } catch { /* ignore invalid href */ }
    }
    return null;
  }

  /**
   * @param {Element} el
   * @param {any} anchor
   */
  function scrollElementIntoViewAndSync(el, anchor) {
    for (const s of [...(anchor.scroll?.containers ?? [])].reverse()) {
      const container = resolveByFingerprint({ target: s.target, element: { selector: s.target?.css, tag: s.target?.tag, text: s.target?.text } });
      container?.scrollTo?.({ top: s.top, left: s.left, behavior: 'instant' });
    }
    if (typeof window.scrollTo === 'function' && anchor.scroll?.window) {
      window.scrollTo({ top: anchor.scroll.window.y || 0, left: anchor.scroll.window.x || 0, behavior: 'instant' });
    }
    const alreadyInView = Boolean(point ? point(el, anchor?.element?.point ?? anchor) : false);
    el.scrollIntoView?.({ block: alreadyInView ? 'nearest' : 'center', inline: 'nearest', behavior: 'instant' });
    scheduleAnchors?.(true);
    if (typeof setTimeout === 'function') {
      /** @type {any} */ (setTimeout(() => scheduleAnchors?.(true), 120))?.unref?.();
      /** @type {any} */ (setTimeout(() => scheduleAnchors?.(true), 340))?.unref?.();
    }
  }

  const readDomSignature = () => `${document?.title || ''}|${typeof document?.body?.innerHTML === 'string' ? document.body.innerHTML.length : -1}|${document?.body?.childElementCount ?? -1}`;

  /**
   * @param {{ anchor?: any, note?: any, request?: number, trustDomain?: string | null, stepMode?: string }} [payload]
   * @returns {Promise<any>}
   */
  async function restoreAnchorV2({ anchor: rawAnchor, note = null, request = Date.now(), trustDomain = null, stepMode = 'full' } = {}) {
    const raw = rawAnchor ?? note?.anchor ?? note?.['x-anchor'] ?? null;
    if (!raw || typeof raw !== 'object') throw new Error('缺少有效的元素锚点数据');
    const effectiveTrust = (trustDomain === 'public' || raw['x-trust-domain'] === 'public' || note?.['x-trust-domain'] === 'public') ? 'public' : 'local';
    const anchor = normalizeElementAnchor(raw, { trustDomain: effectiveTrust, boardId: boardId || null });
    const isSingleStep = stepMode === 'single';
    const isLocateOnly = stepMode === 'locate';
    const targetRoute = anchor.topology?.route ? sanitizeAnchorRoute(anchor.topology.route) : '';

    state.restoring = request;
    const guard = installReplayWriteGuard(window);
    try {
      const currentRoute = sanitizeAnchorRoute(cleanURL());
      const desiredRoute = isLocateOnly ? '' : (isSingleStep ? resolveNextStepRoute(anchor, currentRoute) : targetRoute);
      if (desiredRoute && routeKey(desiredRoute) !== routeKey(currentRoute)) {
        const nav = resolveSafeNavigationUrl(desiredRoute);
        if (!nav.skip && nav.href) {
          let softNavigated = false;
          let foundAfterNav = null;
          const desiredKey = routeKey(desiredRoute);
          const reachedTargetRoute = Boolean(!targetRoute || desiredKey === routeKey(targetRoute));
          if (effectiveTrust !== 'public') {
            const routeOpener = findRouteNavigationOpener(anchor, desiredRoute);
            if (routeOpener) {
              state.lastRestoredStackPushUrl = null;
              dispatchSyntheticClick(routeOpener);
              for (let i = 0; i < 3; i += 1) {
                if (state.lastRestoredStackPushUrl) {
                  state.lastRestoredStackPushUrl = null;
                  return { navigating: true, stepped: isSingleStep, stepKind: 'navigate', targetRoute: desiredRoute, anchorId: anchor.anchorId, blockedWrites: guard.blockedCalls.length };
                }
                if (routeKey(cleanURL()) === desiredKey) { softNavigated = true; break; }
                await wait(50);
                if (state.restoring !== request) return { aborted: true };
              }
              if (softNavigated) {
                updatePage?.();
                for (let i = 0; i < 20; i += 1) {
                  const candidate = reachedTargetRoute ? resolveByFingerprint(anchor) : null;
                  if (isVisibleNode(candidate)) { foundAfterNav = candidate; break; }
                  await wait(80);
                  if (state.restoring !== request) return { aborted: true };
                }
              }
            }
          }
          if (!softNavigated && state.stackEnabled && !nav.hashOnly) {
            const classified = classifyStackNavigation?.(nav.href, '');
            if (classified?.intercept) {
              signal?.(BRIDGE_PAGE_TYPES.PUSH_PAGE, { url: classified.url, presentation: presentationOf?.(classified.url) ?? 'push' });
              return { navigating: true, stepped: isSingleStep, stepKind: 'navigate', targetRoute: desiredRoute, anchorId: anchor.anchorId, blockedWrites: guard.blockedCalls.length };
            }
          }
          if (!softNavigated && nav.hashOnly) {
            // 同文档 Hash 路由：非空 hash 直接赋 location.hash 走原生 hashchange；清空 hash 用 pushState + hashchange/popstate
            try {
              if (nav.hash) {
                location.hash = nav.hash;
              } else if (typeof history?.pushState === 'function') {
                history.pushState(null, '', nav.relative);
                window.dispatchEvent?.(typeof HashChangeEvent === 'function' ? new HashChangeEvent('hashchange') : new Event('hashchange'));
                window.dispatchEvent?.(typeof PopStateEvent === 'function' ? new PopStateEvent('popstate') : new Event('popstate'));
              }
              updatePage?.();
            } catch { /* ignore */ }
            softNavigated = true;
            for (let i = 0; i < 20; i += 1) {
              await wait(80);
              if (state.restoring !== request) return { aborted: true };
              const candidate = reachedTargetRoute ? resolveByFingerprint(anchor) : null;
              if (isVisibleNode(candidate)) { foundAfterNav = candidate; break; }
            }
          } else if (!softNavigated && typeof history?.pushState === 'function' && typeof window.dispatchEvent === 'function') {
            const prevRelative = location.pathname + location.search + location.hash;
            const domBefore = readDomSignature();
            try {
              history.pushState(null, '', nav.relative);
              window.dispatchEvent(typeof PopStateEvent === 'function' ? new PopStateEvent('popstate') : new Event('popstate'));
              if (nav.relative.includes('#')) window.dispatchEvent(typeof HashChangeEvent === 'function' ? new HashChangeEvent('hashchange') : new Event('hashchange'));
              for (let i = 0; i < 10; i += 1) {
                await wait(60);
                if (state.restoring !== request) return { aborted: true };
                const candidate = reachedTargetRoute ? resolveByFingerprint(anchor) : null;
                if (isVisibleNode(candidate)) { foundAfterNav = candidate; softNavigated = true; break; }
                if (readDomSignature() !== domBefore) { softNavigated = true; break; }
              }
              if (!softNavigated && typeof history?.replaceState === 'function') {
                history.replaceState(history.state, '', prevRelative);
              }
            } catch { /* fallback to hard navigation */ }
          }
          if (!softNavigated) {
            setTimeout(() => location.assign(nav.href), 0);
            return { navigating: true, stepped: isSingleStep, stepKind: 'navigate', targetRoute: desiredRoute, anchorId: anchor.anchorId, blockedWrites: guard.blockedCalls.length };
          }
          if (isSingleStep) {
            if (foundAfterNav) scrollElementIntoViewAndSync(foundAfterNav, anchor);
            else {
              scheduleAnchors?.(true);
              if (typeof setTimeout === 'function') /** @type {any} */ (setTimeout(() => scheduleAnchors?.(true), 300))?.unref?.();
            }
            return { located: Boolean(foundAfterNav), stepped: true, stepKind: 'navigate', targetRoute: desiredRoute, anchorId: anchor.anchorId, blockedWrites: guard.blockedCalls.length };
          }
        }
      }

      if (anchor.topology.frames.length > 0) {
        const frameSpec = anchor.topology.frames[0];
        const frameEl = find?.(frameSpec.selector) ?? document.querySelector(frameSpec.selector);
        const record = getNestedFrames?.()?.get(frameEl);
        if (!record || !frameEl || (visible && !visible(frameEl))) throw new Error('请先打开对应的组件页面');
        frameEl.scrollIntoView?.({ block: 'center', inline: 'nearest', behavior: 'instant' });
        const nextFrames = anchor.topology.frames.slice(1);
        const childAnchor = { ...anchor, route: frameSpec.route, topology: { ...anchor.topology, route: frameSpec.route, frames: nextFrames }, frames: nextFrames };
        const nestedRes = await nestedRequest(record, BRIDGE_COMMANDS.RESTORE_ANCHOR_V2, { anchor: childAnchor, request, trustDomain: effectiveTrust });
        if (!nestedRes?.navigating) return nestedRes;
        for (let i = 0; i < 20; i += 1) {
          await wait(100);
          if (state.restoring !== request) return { aborted: true };
          if (record.synced && routeKey((await nestedRequest(record, BRIDGE_COMMANDS.GET_STATE)).route) === routeKey(childAnchor.topology.route)) {
            return await nestedRequest(record, BRIDGE_COMMANDS.RESTORE_ANCHOR_V2, { anchor: childAnchor, request, trustDomain: effectiveTrust });
          }
        }
        throw new Error('请先打开对应的组件页面');
      }

      if (isSingleStep || isLocateOnly) {
        const alreadyPresent = resolveByFingerprint(anchor);
        if (isVisibleNode(alreadyPresent) && alreadyPresent) {
          scrollElementIntoViewAndSync(alreadyPresent, anchor);
          return { located: true, anchorId: anchor.anchorId, trustDomain: effectiveTrust, replayedSteps: 0, blockedWrites: guard.blockedCalls.length };
        }
      }

      if (isLocateOnly) {
        let locatedEl = null;
        for (let i = 0; i < 16; i += 1) {
          if (state.restoring !== request) return { aborted: true };
          locatedEl = resolveByFingerprint(anchor);
          if (isVisibleNode(locatedEl)) break;
          await wait(50);
        }
        if (isVisibleNode(locatedEl) && locatedEl) scrollElementIntoViewAndSync(locatedEl, anchor);
        else scheduleAnchors?.(true);
        return { located: isVisibleNode(locatedEl), stepped: true, anchorId: anchor.anchorId, trustDomain: effectiveTrust, replayedSteps: 0, blockedWrites: guard.blockedCalls.length };
      }

      // 物理安全防线：public 信任域严禁自动 .click() 回放 trail
      let replayedSteps = 0;
      if (effectiveTrust !== 'public') {
        const steps = anchor.trail.filter((/** @type {any} */ step) => step.replayable === true && step.target);
        for (const step of steps) {
          if (state.restoring !== request) return { aborted: true };
          if (step.overlay && visible?.(resolveByFingerprint({ target: step.overlay, element: { selector: step.overlay.css, tag: step.overlay.tag, text: step.overlay.text } }))) continue;
          let opener = null;
          const stepTarget = step.target;
          if (!stepTarget) continue;
          for (let i = 0; i < 15; i += 1) {
            opener = resolveByFingerprint({ target: stepTarget, element: { selector: stepTarget.css, tag: stepTarget.tag, text: stepTarget.text, testId: stepTarget.testId } });
            if (isVisibleNode(opener)) break;
            await wait(60);
          }
          if (!isVisibleNode(opener) || isUnsafeReplayTarget?.(opener)) continue;
          dispatchSyntheticClick(opener);
          replayedSteps += 1;
          let afterStepEl = null;
          for (let i = 0; i < 10; i += 1) {
            await wait(50);
            if (state.restoring !== request) return { aborted: true };
            afterStepEl = resolveByFingerprint(anchor);
            if (isVisibleNode(afterStepEl)) break;
          }
          if (isSingleStep) {
            const stepLocated = isVisibleNode(afterStepEl);
            if (stepLocated && afterStepEl) scrollElementIntoViewAndSync(afterStepEl, anchor);
            else scheduleAnchors?.(true);
            return { located: stepLocated, stepped: true, stepKind: 'overlay', anchorId: anchor.anchorId, trustDomain: effectiveTrust, replayedSteps, blockedWrites: guard.blockedCalls.length };
          }
        }
      }

      let el = null;
      for (let i = 0; i < 20; i += 1) {
        if (state.restoring !== request) return { aborted: true };
        el = resolveByFingerprint(anchor);
        if (isVisibleNode(el)) break;
        await wait(50);
      }
      if (!isVisibleNode(el) || !el) throw new Error('目标元素尚未加载或不可见');

      scrollElementIntoViewAndSync(el, anchor);
      return { located: true, anchorId: anchor.anchorId, trustDomain: effectiveTrust, replayedSteps, blockedWrites: guard.blockedCalls.length };
    } finally {
      guard.release();
      if (state.restoring === request) state.restoring = 0;
    }
  }

  return {
    buildSafeSelector,
    compactSemanticClasses,
    extractFrameworkSourceHint,
    pushTrailStep,
    recordRouteTransition,
    resolveByFingerprint,
    restoreAnchorV2,
    scheduleAsyncCropCapture,
  };
}
