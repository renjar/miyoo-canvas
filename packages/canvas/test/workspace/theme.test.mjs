import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { buildAndStop, canvasRoot, createNodeBundlePlugin, loadBundledModule } from '../helpers/esbuild-test-helper.mjs';
import { createThemeStore } from '../../src/workspace/theme.mjs';
import { findElements, mountHook } from '../helpers/react-hook-harness.mjs';

function environment(saved, dark = false) {
  const media = new EventTarget();
  media.matches = dark;
  const values = new Map([['miyoo-theme', saved]]);
  return {
    document: { documentElement: { dataset: {} } },
    localStorage: { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value) },
    matchMedia: () => media,
    setDark(matches) {
      media.matches = matches;
      media.dispatchEvent(new Event('change'));
    },
  };
}

test('主题跟随系统，显式选择持久化并覆盖系统外观', () => {
  const browser = environment('invalid', true);
  const store = createThemeStore(browser);
  const observed = [];
  const unsubscribe = store.subscribe(() => observed.push(store.getSnapshot()));
  assert.deepEqual(store.getSnapshot(), { preference: 'system', mode: 'dark' });
  browser.setDark(false);
  store.cycle();
  browser.setDark(true);
  assert.equal(browser.document.documentElement.dataset.theme, 'light');
  store.cycle();
  assert.deepEqual(createThemeStore(browser).getSnapshot(), { preference: 'dark', mode: 'dark' });
  store.cycle();
  assert.equal(browser.localStorage.getItem('miyoo-theme'), 'system');
  unsubscribe();
  browser.setDark(false);
  assert.deepEqual(observed, [
    { preference: 'system', mode: 'light' },
    { preference: 'light', mode: 'light' },
    { preference: 'dark', mode: 'dark' },
    { preference: 'system', mode: 'dark' },
  ]);
});

test('存储不可用时默认跟随系统，仍可切换当前主题', () => {
  const browser = environment(undefined, true);
  Object.defineProperty(browser, 'localStorage', { get() { throw new Error('存储被禁用'); } });
  const store = createThemeStore(browser);
  assert.equal(store.getSnapshot().mode, 'dark');
  store.cycle();
  assert.equal(browser.document.documentElement.dataset.theme, 'light');
  store.setPreference('dark');
  assert.equal(browser.document.documentElement.dataset.theme, 'dark');
  assert.equal(store.getSnapshot().preference, 'dark');
  store.setPreference('invalid');
  assert.equal(store.getSnapshot().preference, 'dark');
});

test('ThemeToggle 在跟随系统/浅色/深色间使用 Monitor/Sun/Moon 图标并支持 MorphGlyph 形变', async t => {
  const savedWindow = globalThis.window;
  const savedRaf = globalThis.requestAnimationFrame;
  const savedCancelRaf = globalThis.cancelAnimationFrame;
  const savedCss = globalThis.CSS;
  const browser = environment('system', false);
  globalThis.window = browser;
  globalThis.requestAnimationFrame = () => 0;
  globalThis.cancelAnimationFrame = () => {};
  globalThis.CSS = { supports: () => true };
  t.after(() => {
    globalThis.window = savedWindow;
    globalThis.requestAnimationFrame = savedRaf;
    globalThis.cancelAnimationFrame = savedCancelRaf;
    globalThis.CSS = savedCss;
  });

  const built = await buildAndStop({
    absWorkingDir: canvasRoot,
    entryPoints: ['src/workspace/theme-toggle.jsx'],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'node',
    jsx: 'automatic',
    plugins: [createNodeBundlePlugin({ shimReactDom: true })],
    loader: { '.jsx': 'jsx', '.css': 'empty', '.svg': 'dataurl' },
  });
  const { ThemeToggle } = await import(`data:text/javascript;base64,${Buffer.from(built.outputFiles[0].text, 'utf8').toString('base64')}`);
  const { icons } = await loadBundledModule('src/ui/icons.jsx', { shimReactDom: true, jsx: 'automatic' });

  const systemMarkup = renderToStaticMarkup(React.createElement(ThemeToggle));
  assert.match(systemMarkup, /aria-label="主题：跟随系统"/);
  assert.match(systemMarkup, /data-morph="theme"/);
  assert.match(systemMarkup, /data-glyph="Monitor"/);

  const readGlyph = pref => {
    browser.localStorage.setItem('miyoo-theme', pref);
    const prev = globalThis.window;
    globalThis.window = browser;
    return prev;
  };
  const code = built.outputFiles[0].text;
  const loadWithPref = async pref => {
    const prev = readGlyph(pref);
    try {
      const mod = await import(`data:text/javascript;base64,${Buffer.from(code, 'utf8').toString('base64')}#${pref}`);
      const hook = mountHook(mod.ThemeToggle, [{}]);
      const iconEl = hook.result?.props?.icon;
      hook.unmount();
      return { label: hook.result?.props?.tooltip, name: iconEl?.props?.name };
    } finally {
      globalThis.window = prev;
    }
  };
  assert.deepEqual(await loadWithPref('light'), { label: '主题：浅色', name: 'Sun' });
  assert.deepEqual(await loadWithPref('dark'), { label: '主题：深色', name: 'Moon' });

  assert.ok(icons.Monitor, 'icons.jsx 必须导出 Monitor');
  assert.ok(icons.Sun, 'icons.jsx 必须导出 Sun');
  assert.ok(icons.Moon, 'icons.jsx 必须导出 Moon');
});
