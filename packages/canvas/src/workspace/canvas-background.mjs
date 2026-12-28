/** 画布背景预设色板（按当前生效主题严格隔离浅色 / 深色预设集）。 */
export const LIGHT_CANVAS_BG_PRESETS = Object.freeze([
  Object.freeze({ id: 'default', label: '默认' }),
  Object.freeze({ id: 'pure', label: '极简' }),
  Object.freeze({ id: 'soft', label: '柔灰' }),
  Object.freeze({ id: 'warm', label: '暖灰' }),
  Object.freeze({ id: 'cool', label: '冷灰' }),
]);

export const DARK_CANVAS_BG_PRESETS = Object.freeze([
  Object.freeze({ id: 'default', label: '默认' }),
  Object.freeze({ id: 'pure', label: '深黑' }),
  Object.freeze({ id: 'soft', label: '石墨' }),
  Object.freeze({ id: 'warm', label: '暖炭' }),
  Object.freeze({ id: 'cool', label: '靛灰' }),
  Object.freeze({ id: 'charcoal', label: '深炭' }),
]);

export const CANVAS_BG_PRESETS = Object.freeze([
  ...LIGHT_CANVAS_BG_PRESETS,
  Object.freeze({ id: 'charcoal', label: '深炭' }),
]);

export const lightCanvasBgIds = LIGHT_CANVAS_BG_PRESETS.map(preset => preset.id);
export const darkCanvasBgIds = DARK_CANVAS_BG_PRESETS.map(preset => preset.id);
export const canvasBgIds = CANVAS_BG_PRESETS.map(preset => preset.id);

export function getCanvasBgPresetsForMode(mode = 'light') {
  return mode === 'dark' ? DARK_CANVAS_BG_PRESETS : LIGHT_CANVAS_BG_PRESETS;
}

export function resolveCanvasBgForMode(canvasBg = 'default', mode = 'light') {
  const allowed = mode === 'dark' ? darkCanvasBgIds : lightCanvasBgIds;
  return allowed.includes(canvasBg) ? canvasBg : 'default';
}
