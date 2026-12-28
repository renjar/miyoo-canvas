// @ts-check

/**
 * @param {{
 *   isPc: boolean,
 *   hasReceivedSafeAreaUpdate?: boolean,
 *   later?: (fn: () => void, ms: number) => any,
 *   unlater?: (id: any) => void,
 * }} ctx
 * @param {() => number} now
 */
export function createSafeAreaWaiter(ctx, now) {
  let settledAt = 0;
  /** @type {Array<() => void>} */
  let waiters = [];
  ctx.hasReceivedSafeAreaUpdate = false;

  const waitFrames = () => new Promise(/** @param {(value?: void) => void} resolve */ resolve => {
    if (typeof requestAnimationFrame !== 'function') { resolve(); return; }
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  });

  /** @param {number} [timeoutMs] */
  function wait(timeoutMs = 200) {
    if (ctx.isPc) return Promise.resolve();
    if (ctx.hasReceivedSafeAreaUpdate) {
      return now() - settledAt < 250 ? waitFrames() : Promise.resolve();
    }
    return new Promise(/** @param {(value?: void) => void} resolve */ resolve => {
      let done = false;
      /** @type {any} */
      let timer = 0;
      const finish = () => {
        if (done) return;
        done = true;
        if (timer) ctx.unlater?.(timer);
        void waitFrames().then(() => resolve());
      };
      waiters.push(finish);
      if (timeoutMs > 0 && typeof ctx.later === 'function') {
        timer = ctx.later(() => {
          waiters = waiters.filter(item => item !== finish);
          finish();
        }, timeoutMs);
      } else {
        waiters = waiters.filter(item => item !== finish);
        resolve();
      }
    });
  }

  function notify() {
    ctx.hasReceivedSafeAreaUpdate = true;
    settledAt = now();
    if (!waiters.length) return;
    const list = waiters;
    waiters = [];
    for (const finish of list) finish();
  }

  return { wait, notify };
}
