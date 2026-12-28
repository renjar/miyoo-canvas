import React from 'react';

function sameDeps(prev, next) {
  if (!prev || !next || prev.length !== next.length) return false;
  for (let i = 0; i < prev.length; i += 1) {
    if (!Object.is(prev[i], next[i])) return false;
  }
  return true;
}

function getDispatcherSlot() {
  const internals = React.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE
    ?? React.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_USE_SHARED_INTERNALS
    ?? React.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED?.ReactCurrentDispatcher;
  if (!internals) throw new Error('无法访问 React dispatcher internals');
  if ('H' in internals) return { internals, key: 'H' };
  if ('current' in internals) return { internals, key: 'current' };
  throw new Error('不支持的 React dispatcher 结构');
}

/**
 * 在 Node 环境轻量挂载函数组件或 Hook，支持状态更新、Effect 刷写与返回树检查。
 */
export function mountHook(renderFn, initialArgs = []) {
  const hooks = [];
  let cursor = 0;
  let idCounter = 0;
  let pendingLayout = [];
  let pendingEffects = [];
  let cleanups = [];
  let lastResult;
  let lastArgs = initialArgs;

  const { internals, key } = getDispatcherSlot();

  function runWithDispatcher(fn) {
    const prev = internals[key];
    cursor = 0;
    idCounter = 0;
    pendingLayout = [];
    pendingEffects = [];

    const dispatcher = {
      useState(init) {
        const index = cursor++;
        if (!(index in hooks)) {
          hooks[index] = { state: typeof init === 'function' ? init() : init };
        }
        const entry = hooks[index];
        const setState = next => {
          entry.state = typeof next === 'function' ? next(entry.state) : next;
        };
        return [entry.state, setState];
      },
      useReducer(reducer, initArg, init) {
        const index = cursor++;
        if (!(index in hooks)) {
          hooks[index] = { state: init ? init(initArg) : initArg };
        }
        const entry = hooks[index];
        const dispatch = action => {
          entry.state = reducer(entry.state, action);
        };
        return [entry.state, dispatch];
      },
      useRef(initialValue) {
        const index = cursor++;
        if (!(index in hooks)) {
          hooks[index] = { current: initialValue };
        }
        return hooks[index];
      },
      useMemo(factory, deps) {
        const index = cursor++;
        const prevEntry = hooks[index];
        if (prevEntry && sameDeps(prevEntry.deps, deps)) return prevEntry.value;
        const value = factory();
        hooks[index] = { value, deps };
        return value;
      },
      useCallback(fn, deps) {
        const index = cursor++;
        const prevEntry = hooks[index];
        if (prevEntry && sameDeps(prevEntry.deps, deps)) return prevEntry.value;
        hooks[index] = { value: fn, deps };
        return fn;
      },
      useEffect(create, deps) {
        const index = cursor++;
        const prevEntry = hooks[index];
        if (!prevEntry || !sameDeps(prevEntry.deps, deps)) {
          const record = { create, deps, cleanup: prevEntry?.cleanup };
          hooks[index] = record;
          pendingEffects.push(record);
        }
      },
      useLayoutEffect(create, deps) {
        const index = cursor++;
        const prevEntry = hooks[index];
        if (!prevEntry || !sameDeps(prevEntry.deps, deps)) {
          const record = { create, deps, cleanup: prevEntry?.cleanup };
          hooks[index] = record;
          pendingLayout.push(record);
        }
      },
      useInsertionEffect(create, deps) {
        const index = cursor++;
        const prevEntry = hooks[index];
        if (!prevEntry || !sameDeps(prevEntry.deps, deps)) {
          const record = { create, deps, cleanup: prevEntry?.cleanup };
          hooks[index] = record;
          pendingLayout.push(record);
        }
      },
      useId() {
        return `:r${idCounter++}:`;
      },
      useSyncExternalStore(_subscribe, getSnapshot, getServerSnapshot) {
        return typeof getSnapshot === 'function' ? getSnapshot() : getServerSnapshot();
      },
      useContext(ctx) {
        return ctx?._currentValue;
      },
      useImperativeHandle(ref, create, deps) {
        const index = cursor++;
        const prevEntry = hooks[index];
        if (!prevEntry || !sameDeps(prevEntry.deps, deps)) {
          hooks[index] = { deps };
          const value = create();
          if (typeof ref === 'function') ref(value);
          else if (ref && typeof ref === 'object') ref.current = value;
        }
      },
    };

    internals[key] = dispatcher;
    try {
      return fn();
    } finally {
      internals[key] = prev;
    }
  }

  function flushList(list) {
    for (const record of list) {
      if (typeof record.cleanup === 'function') {
        record.cleanup();
        record.cleanup = undefined;
      }
      const nextCleanup = record.create();
      if (typeof nextCleanup === 'function') {
        record.cleanup = nextCleanup;
        cleanups.push(record);
      }
    }
  }

  function render(args = lastArgs, { flushEffects = false } = {}) {
    lastArgs = args;
    lastResult = runWithDispatcher(() => renderFn(...args));
    if (flushEffects) {
      flushList(pendingLayout);
      flushList(pendingEffects);
    }
    return lastResult;
  }

  function flush() {
    flushList(pendingLayout);
    flushList(pendingEffects);
    pendingLayout = [];
    pendingEffects = [];
  }

  function unmount() {
    for (const record of cleanups) {
      if (typeof record.cleanup === 'function') {
        record.cleanup();
        record.cleanup = undefined;
      }
    }
    cleanups = [];
  }

  render(initialArgs);
  return {
    get result() { return lastResult; },
    render,
    flush,
    unmount,
  };
}

/**
 * 深度查找 React 元素树中符合条件的节点。
 */
export function findElements(node, predicate, out = []) {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    for (const item of node) findElements(item, predicate, out);
    return out;
  }
  if (predicate(node)) out.push(node);
  const children = node.props?.children;
  if (children !== undefined) findElements(children, predicate, out);
  return out;
}
