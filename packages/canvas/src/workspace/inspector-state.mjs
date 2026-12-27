/**
 * 画板信息面板的收起 / 展开 / 停靠位置状态机。
 * `pinned` 仅控制位置偏好（默认 true 固定右侧，false 跟随画板），不控制显隐时机。
 */

export function readInspectorPinned(storage, key) {
  try {
    return storage?.getItem(key) !== 'false';
  } catch {
    return true;
  }
}

export function initialInspectorState({ pinned = true } = {}) {
  return { pinned: Boolean(pinned), open: false, showingBoard: false };
}

export function selectBoardInspectorState(state, { id, count, mode = 'preview', user = true } = {}) {
  if (mode !== 'preview') return state;
  const selectedCount = count ?? (id ? 1 : 0);
  if (selectedCount >= 2) {
    return { ...state, open: true, showingBoard: true };
  }
  if (!user && !state.pinned) return state;
  if (state.pinned && state.open) {
    const open = Boolean(id);
    return { ...state, open, showingBoard: open };
  }
  return { ...state, open: false, showingBoard: false };
}

export function inspectBoardInspectorState(state, { id, prevSelected, keepOpen = false } = {}) {
  if (!id) return state;
  if (keepOpen || id !== prevSelected) {
    return { ...state, open: true, showingBoard: true };
  }
  const nextOpen = !state.open;
  return { ...state, open: nextOpen, showingBoard: nextOpen };
}

export function closeInspectorState(state) {
  return { pinned: Boolean(state?.pinned), open: false, showingBoard: false };
}

export function togglePinInspectorState(state) {
  return { ...state, pinned: !state.pinned };
}
