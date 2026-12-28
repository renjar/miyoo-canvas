// @ts-check

/**
 * 浏览器端非关键异步探测/降级收口：失败时返回指定回退值，避免未处理拒绝中断主链路。
 * 保持纯浏览器同构，不依赖任何 `node:*` 模块。
 * @template T
 * @template [F=null]
 * @param {PromiseLike<T> | null | undefined} promise
 * @param {F} [fallback]
 * @returns {Promise<T | F>}
 */
export function settleBrowserPromise(promise, fallback = /** @type {F} */ (null)) {
  if (!promise || typeof promise.then !== 'function') return Promise.resolve(fallback);
  return Promise.resolve(promise).then(value => value, () => fallback);
}
