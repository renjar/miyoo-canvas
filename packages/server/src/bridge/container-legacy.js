// @ts-check
import { isForbiddenPrototypeKey } from '@miyoo/schema/container';

/**
 * 同步 App 容器旧通道桥接（iOS webkitHandler / Android nativeObject）。
 * 支持首帧挂载与运行态切换设备机型（ios <-> android）时自动卸载旧通道并挂载新通道。
 * @param {{
 *   isAppContainer: boolean,
 *   container: any,
 *   getClientType: () => string | undefined,
 *   runNativeAction: (spec: any, data: any) => boolean,
 *   traceNative: (channelName: string, name: string, handled: boolean) => void,
 * }} opts
 */
export function createLegacyBridgeSync({ isAppContainer, container, getClientType, runNativeAction, traceNative }) {
  let mountedIos = false;
  let mountedAndroid = false;
  let hadWebkitBeforeMount = false;
  let hadNativeObjBeforeMount = false;

  return function syncLegacyBridge() {
    if (!isAppContainer) return;
    const config = container?.bridge;
    const legacy = config && typeof config === 'object' && config.legacy && typeof config.legacy === 'object' ? config.legacy : null;
    if (!legacy) return;
    const clientType = getClientType();
    const target = clientType === 'ios' ? 'ios' : (clientType === 'android' ? 'android' : null);
    if ((target === 'ios' && mountedIos) || (target === 'android' && mountedAndroid) || (!target && !mountedIos && !mountedAndroid)) {
      return;
    }
    /**
     * @param {unknown} type
     * @param {unknown} data
     */
    const dispatch = (type, data) => {
      const key = String(type);
      const spec = legacy.calls && Object.hasOwn(legacy.calls, key) ? legacy.calls[key] : null;
      if (spec) {
        const ok = runNativeAction(spec, data);
        traceNative('legacy', key + (spec.label ? ' ' + spec.label : ''), ok !== false);
      } else {
        traceNative('legacy', key, false);
      }
    };
    try {
      if (mountedIos && target !== 'ios' && legacy.webkitHandler && !isForbiddenPrototypeKey(legacy.webkitHandler)) {
        if (window.webkit?.messageHandlers && Object.hasOwn(window.webkit.messageHandlers, legacy.webkitHandler)) {
          const restHandlers = { ...window.webkit.messageHandlers };
          delete restHandlers[legacy.webkitHandler];
          if (!hadWebkitBeforeMount && Object.keys(restHandlers).length === 0) {
            try { delete window.webkit; } catch { Object.defineProperty(window, 'webkit', { configurable: true, value: undefined }); }
          } else {
            Object.defineProperty(window, 'webkit', { configurable: true, value: { ...window.webkit, messageHandlers: restHandlers } });
          }
        }
        mountedIos = false;
      }
      if (mountedAndroid && target !== 'android' && legacy.nativeObject && legacy.nativeMethod && !isForbiddenPrototypeKey(legacy.nativeObject) && !isForbiddenPrototypeKey(legacy.nativeMethod)) {
        /** @type {Record<string, any>} */
        const win = window;
        if (win[legacy.nativeObject] && typeof win[legacy.nativeObject] === 'object') {
          const restObj = { ...win[legacy.nativeObject] };
          delete restObj[legacy.nativeMethod];
          if (!hadNativeObjBeforeMount && Object.keys(restObj).length === 0) {
            try { delete win[legacy.nativeObject]; } catch { win[legacy.nativeObject] = undefined; }
          } else {
            win[legacy.nativeObject] = restObj;
          }
        }
        mountedAndroid = false;
      }
      if (target === 'ios' && !mountedIos && legacy.webkitHandler && !isForbiddenPrototypeKey(legacy.webkitHandler)) {
        hadWebkitBeforeMount = Object.hasOwn(window, 'webkit') && window.webkit !== undefined;
        const handlers = {
          ...(window.webkit?.messageHandlers ?? {}),
          [legacy.webkitHandler]: {
            postMessage: (/** @type {any} */ message) => dispatch(message?.type, message?.shareData !== undefined ? message.shareData : message?.data),
          },
        };
        Object.defineProperty(window, 'webkit', { configurable: true, value: { ...(window.webkit ?? {}), messageHandlers: handlers } });
        mountedIos = true;
      } else if (
        target === 'android' &&
        !mountedAndroid &&
        legacy.nativeObject && legacy.nativeMethod &&
        !isForbiddenPrototypeKey(legacy.nativeObject) && !isForbiddenPrototypeKey(legacy.nativeMethod)
      ) {
        /** @type {Record<string, any>} */
        const win = window;
        hadNativeObjBeforeMount = Object.hasOwn(win, legacy.nativeObject) && win[legacy.nativeObject] !== undefined;
        win[legacy.nativeObject] = {
          ...(win[legacy.nativeObject] ?? {}),
          [legacy.nativeMethod]: (/** @type {unknown} */ type, /** @type {unknown} */ data) => dispatch(type, data),
        };
        mountedAndroid = true;
      }
    } catch { /* 运行环境不允许时跳过。 */ }
  };
}
