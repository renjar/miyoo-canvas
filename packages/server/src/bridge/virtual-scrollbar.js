// @ts-check
// 虚拟滚动条：手机 / 平板设备隐藏桌面原生滚动条，滚动时在容器右缘展示细长叠加滚动条并渐隐。
// PC 设备保留原生滚动条。
const NATIVE_SCROLLBAR_CSS = '*{scrollbar-width:none!important}*::-webkit-scrollbar{display:none!important;width:0!important;height:0!important}';

/**
 * @param {Pick<import('./bridge-env.d.ts').BridgeEnv, 'script' | 'later' | 'unlater' | 'miyooOverlaySelector'>} env
 * @param {Pick<import('./bridge-env.d.ts').BridgeState, 'isPc' | 'currentSafeArea' | 'boardTheme'>} state
 */
export function createVirtualScrollbarController(env, state) {
  const { script, later, unlater, miyooOverlaySelector } = env;
  /** @type {CSSStyleSheet | undefined} */
  let scrollbarSheet;
  /** @type {HTMLStyleElement | undefined} */
  let scrollbarStyleEl;
  /** @type {HTMLElement | undefined} */
  let vscrollHost;
  /** @type {HTMLDivElement | undefined} */
  let vscrollThumb;
  /** @type {any} */
  let vscrollFadeTimer = 0;
  let vscrollListening = false;

  function remove() {
    try {
      if (scrollbarSheet && document.adoptedStyleSheets) {
        document.adoptedStyleSheets = document.adoptedStyleSheets.filter(sheet => sheet !== scrollbarSheet);
      }
    } catch { /* 忽略不可写的 adoptedStyleSheets。 */ }
    scrollbarSheet = undefined;
    scrollbarStyleEl?.remove?.();
    scrollbarStyleEl = undefined;
    unlater(vscrollFadeTimer);
    vscrollHost?.remove?.();
    vscrollHost = vscrollThumb = undefined;
  }

  /** @param {Event} event */
  function show(event) {
    if (state.isPc || !vscrollThumb) return;
    const target = /** @type {any} */ (event.target);
    const isDoc = target === document || target === document.documentElement || target === document.body;
    const el = /** @type {Element | null} */ (isDoc ? (document.scrollingElement || document.documentElement) : target);
    if (!el || (!isDoc && (el.nodeType !== 1 || el.closest?.(miyooOverlaySelector)))) return;
    const client = isDoc ? window.innerHeight : el.clientHeight;
    const total = el.scrollHeight;
    const max = total - client;
    if (!(max > 1) || client < 24) {
      vscrollThumb.style.opacity = '0';
      return;
    }
    let top;
    let bottom;
    let right;
    if (isDoc) {
      top = state.currentSafeArea.top;
      bottom = window.innerHeight - state.currentSafeArea.bottom;
      right = window.innerWidth;
    } else {
      const rect = el.getBoundingClientRect();
      top = Math.max(0, rect.top);
      bottom = Math.min(window.innerHeight, rect.bottom);
      right = Math.min(window.innerWidth, rect.right);
      if (bottom - top < 24) {
        vscrollThumb.style.opacity = '0';
        return;
      }
    }
    const trackTop = top + 3;
    const track = Math.max(0, bottom - top - 6);
    const length = Math.max(24, Math.min(track, track * client / total));
    const position = Math.min(max, Math.max(0, el.scrollTop)) / max;
    const style = vscrollThumb.style;
    style.height = length + 'px';
    style.transform = `translate(${Math.round(right - 5)}px,${(trackTop + (track - length) * position).toFixed(1)}px)`;
    style.background = state.boardTheme === 'dark' ? 'rgba(255,255,255,.5)' : 'rgba(0,0,0,.4)';
    style.transition = 'none';
    style.opacity = '1';
    unlater(vscrollFadeTimer);
    vscrollFadeTimer = later(() => {
      if (!vscrollThumb) return;
      vscrollThumb.style.transition = 'opacity .35s ease';
      vscrollThumb.style.opacity = '0';
    }, 800);
  }

  function mount() {
    if (typeof document === 'undefined' || !document.documentElement) return;
    if (!scrollbarSheet && !scrollbarStyleEl) {
      try {
        const sheet = new CSSStyleSheet();
        sheet.replaceSync(NATIVE_SCROLLBAR_CSS);
        document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
        scrollbarSheet = sheet;
      } catch {
        const style = document.createElement?.('style');
        const parent = document.head || document.documentElement;
        if (style && parent) {
          const nonce = script?.dataset.miyooStyleNonce;
          if (nonce) style.setAttribute('nonce', nonce);
          style.id = 'miyoo-scrollbar-style';
          style.textContent = NATIVE_SCROLLBAR_CSS;
          parent.appendChild(style);
          scrollbarStyleEl = style;
        }
      }
    }
    if (!vscrollHost && typeof document.documentElement.attachShadow === 'function') {
      const host = document.createElement('miyoo-virtual-scrollbar');
      host.setAttribute('data-miyoo-vscroll', '');
      host.setAttribute('aria-hidden', 'true');
      host.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483646;pointer-events:none;display:block';
      const thumb = document.createElement('div');
      thumb.style.cssText = 'position:fixed;left:0;top:0;width:3px;height:24px;border-radius:2px;opacity:0;pointer-events:none;will-change:transform,opacity';
      host.attachShadow({ mode: 'open' }).appendChild(thumb);
      document.documentElement.appendChild(host);
      vscrollHost = host;
      vscrollThumb = thumb;
    }
    if (!vscrollListening && typeof document.addEventListener === 'function') {
      vscrollListening = true;
      document.addEventListener('scroll', show, { capture: true, passive: true });
    }
  }

  function sync() {
    try {
      if (state.isPc) remove();
      else mount();
    } catch { /* 运行环境不支持时保持原生滚动条。 */ }
  }

  return { sync, remove, mount };
}
