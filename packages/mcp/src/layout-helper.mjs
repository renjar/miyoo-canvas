// @ts-check
import {
  BOARD_HEADING_HEIGHT,
  computeAutoPosition as sharedComputeAutoPosition,
  computeLayoutAvoidance,
  DEFAULT_MAX_BOARDS_PER_ROW,
  devicePresets,
  mergeSectionAutoExpand,
  resolveBoardSize,
  STANDARD_COL_GAP,
  STANDARD_ROW_GAP,
} from '@miyoo/schema/layout';

export const COL_GAP = STANDARD_COL_GAP;
export const ROW_GAP = STANDARD_ROW_GAP;
export const HEADING_HEIGHT = BOARD_HEADING_HEIGHT;
export const MAX_BOARDS_PER_ROW = DEFAULT_MAX_BOARDS_PER_ROW;
export const DEVICE_PRESETS = devicePresets;

export { computeLayoutAvoidance, mergeSectionAutoExpand, resolveBoardSize };

/** @param {Record<string, any>} options */
export function computeAutoPosition(options) {
  return /** @type {any} */ (sharedComputeAutoPosition)({
    colGap: COL_GAP,
    rowGap: ROW_GAP,
    headingHeight: HEADING_HEIGHT,
    ...options,
  });
}

/**
 * @param {Map<string, any>} containerRowStates
 * @param {string} parentKey
 * @param {Array<Record<string, any>>} progressiveScenes
 * @param {Record<string, any>} draftLayout
 */
export function resolveContainerRowState(containerRowStates, parentKey, progressiveScenes, draftLayout) {
  let state = containerRowStates.get(parentKey);
  if (state) return state;
  const rowIndexById = new Map();
  const rowYByIndex = new Map();
  const tolerance = HEADING_HEIGHT + ROW_GAP;
  const placed = [];
  for (const s of progressiveScenes) {
    if ((s.parent ?? '__root__') !== parentKey) continue;
    const pos = draftLayout.nodes?.[s.id];
    if (pos && Number.isFinite(pos.x) && Number.isFinite(pos.y)) placed.push({ id: s.id, y: pos.y });
  }
  placed.sort((a, b) => a.y - b.y);
  for (const entry of placed) {
    let matched = null;
    for (const [idx, yVal] of rowYByIndex) {
      if (Math.abs(entry.y - yVal) < tolerance) { matched = idx; break; }
    }
    if (matched === null) {
      matched = rowYByIndex.size;
      rowYByIndex.set(matched, entry.y);
    }
    rowIndexById.set(entry.id, matched);
  }
  state = { rowIndexById, rowYByIndex, branchCountBySource: new Map() };
  containerRowStates.set(parentKey, state);
  return state;
}

/**
 * @param {{ rowIndexById: Map<string, number>, rowYByIndex: Map<number, number> }} state
 * @param {string} boardIdValue
 * @param {number} y
 * @param {number | null} [preferredRow]
 */
export function recordPlacedRow(state, boardIdValue, y, preferredRow = null) {
  const tolerance = HEADING_HEIGHT + ROW_GAP;
  for (const [idx, yVal] of state.rowYByIndex) {
    if (Math.abs(y - yVal) < tolerance) {
      state.rowIndexById.set(boardIdValue, idx);
      return;
    }
  }
  const assigned = typeof preferredRow === 'number' && Number.isInteger(preferredRow) && preferredRow >= 0 && !state.rowYByIndex.has(preferredRow)
    ? preferredRow
    : (state.rowYByIndex.size ? Math.max(...state.rowYByIndex.keys()) + 1 : 0);
  state.rowYByIndex.set(assigned, y);
  state.rowIndexById.set(boardIdValue, assigned);
}
