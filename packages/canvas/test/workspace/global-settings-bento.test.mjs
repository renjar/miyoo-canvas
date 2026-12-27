import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { canvasRoot, loadBundledModule } from '../helpers/esbuild-test-helper.mjs';
import { summarizeLocalVoiceRuntime } from '../../src/workspace/global-settings-runtime.mjs';
import { createCapabilityGate, filterShortcutGroups } from '../../src/workspace/capabilities.mjs';

describe('全局设置单层面板、快捷键编排、渲染隔离与语音运行态摘要', () => {
  test('[业务] summarizeLocalVoiceRuntime：覆盖就绪/下载中/失败/不支持/部分就绪/待准备全部状态', () => {
    const ready = summarizeLocalVoiceRuntime(
      { state: 'ready', supported: true },
      { state: 'ready', supported: true },
    );
    assert.equal(ready.state, 'ready');
    assert.equal(ready.tone, 'success');
    assert.equal(ready.actionKind, null);

    const downloading = summarizeLocalVoiceRuntime(
      { state: 'downloading', downloadedBytes: 150, totalBytes: 300 },
      { state: 'downloading', downloadedBytes: 150, totalBytes: 300 },
    );
    assert.equal(downloading.state, 'downloading');
    assert.equal(downloading.tone, 'active');
    assert.equal(downloading.progressPercent, 50);
    assert.match(downloading.detail, /50%/);

    const failed = summarizeLocalVoiceRuntime(
      { state: 'error', error: '校验失败' },
      { state: 'not_installed' },
    );
    assert.equal(failed.state, 'error');
    assert.equal(failed.tone, 'danger');
    assert.equal(failed.actionKind, 'retry');
    assert.equal(failed.detail, '校验失败');

    const unsupported = summarizeLocalVoiceRuntime(
      { state: 'unsupported', supported: false },
      { state: 'not_installed', supported: false },
    );
    assert.equal(unsupported.state, 'unsupported');
    assert.equal(unsupported.isUnsupported, true);
    assert.equal(unsupported.actionKind, null);

    const partial = summarizeLocalVoiceRuntime(
      { state: 'ready', supported: true },
      { state: 'not_installed', supported: true },
    );
    assert.equal(partial.state, 'partial');
    assert.equal(partial.tone, 'warning');
    assert.equal(partial.actionKind, 'prepare');

    const idle = summarizeLocalVoiceRuntime({ state: 'idle' }, { state: 'not_installed' });
    assert.equal(idle.state, 'idle');
    assert.equal(idle.actionKind, 'prepare');
  });

  test('[业务] GlobalSettingsMenu / SETTINGS_CATEGORIES：4 分类编排清晰、公网能力门控收敛且关闭态零重算', async () => {
    const mod = await loadBundledModule(`${canvasRoot}/src/workspace/global-settings-menu.jsx`, {
      shimReactDom: true,
      jsx: 'automatic',
    });

    assert.deepEqual(
      mod.SETTINGS_CATEGORIES.map(item => item.id),
      ['appearance', 'ai-voice', 'shortcuts', 'profile'],
    );

    let sections = [];
    function Probe() {
      sections = mod.useGlobalSettingsSections({ serverMode: 'local' });
      return null;
    }
    renderToStaticMarkup(React.createElement(Probe));
    assert.ok(sections.some(s => s.id === 'theme' && s.categoryId === 'appearance'));
    assert.ok(sections.some(s => s.id === 'font-size' && s.categoryId === 'appearance'));
    assert.ok(sections.some(s => s.id === 'canvas-bg' && s.categoryId === 'appearance'));
    assert.ok(sections.some(s => s.id === 'hide-device-notch' && s.categoryId === 'appearance'));
    assert.ok(sections.some(s => s.id === 'comment-default-input' && s.categoryId === 'ai-voice'));
    assert.ok(sections.some(s => s.id === 'voice-polish-toggles' && s.categoryId === 'ai-voice'));
    assert.ok(sections.some(s => s.id === 'voice-api-config' && s.categoryId === 'ai-voice'));

    const publicSections = [];
    function PublicProbe() {
      publicSections.push(...mod.useGlobalSettingsSections({ serverMode: 'public-review' }));
      return null;
    }
    renderToStaticMarkup(React.createElement(PublicProbe));
    assert.ok(!publicSections.some(s => s.id === 'voice-api-config'));
    assert.ok(!publicSections.some(s => s.id === 'voice-polish-toggles'));
    assert.ok(!publicSections.some(s => s.id === 'comment-default-input'));

    // 关闭态仅渲染轻量触发按钮，彻底零空壳、零设置主体与零运行时拉取
    let fetchBotsCalls = 0;
    const closedHtml = renderToStaticMarkup(React.createElement(mod.GlobalSettingsMenu, {
      profile: { name: '阿杰', avatar: { kind: 'preset', id: 'p1' } },
      serverMode: 'local',
      appVersion: '0.15.0',
      agentLaunch: { fetchBots: () => { fetchBotsCalls += 1; return []; } },
    }));
    assert.match(closedHtml, /global-settings-trigger/);
    assert.doesNotMatch(closedHtml, /global-settings-drawer/);
    assert.doesNotMatch(closedHtml, /global-settings-panel/);
    assert.doesNotMatch(closedHtml, /global-settings-nav-appearance/);
    assert.equal(fetchBotsCalls, 0, '关闭态绝不触发 Bot 列表拉取');

    // 打开态单层原生悬浮面板：含 dialog ARIA、轻遮罩、3 列主题预览卡与 3 列 Aa 字阶卡
    const openHtml = renderToStaticMarkup(React.createElement(mod.GlobalSettingsDrawerBody, {
      drawerId: 'settings-test-id',
      open: true,
      onClose: () => {},
      onExited: () => {},
      triggerLabel: '全局设置',
      profile: { name: '阿杰', avatar: { kind: 'preset', id: 'p1' } },
      serverMode: 'local',
      appVersion: '0.15.0',
    }));
    assert.match(openHtml, /class="global-settings-overlay"[^>]*data-state="open"/);
    assert.match(openHtml, /data-testid="global-settings-backdrop"/);
    assert.match(openHtml, /role="dialog"[^>]*aria-modal="true"[^>]*aria-label="全局设置"/);
    assert.match(openHtml, /data-testid="global-settings-theme"/);
    assert.match(openHtml, /data-theme-option="system"[\s\S]*data-theme-option="light"[\s\S]*data-theme-option="dark"/);
    assert.match(openHtml, /data-testid="global-settings-font-size"/);
    assert.match(openHtml, /data-font-size-option="standard"[\s\S]*>Aa<[\s\S]*data-font-size-option="large"[\s\S]*>Aa<[\s\S]*data-font-size-option="xlarge"[\s\S]*>Aa</);
    assert.doesNotMatch(openHtml, /astryx-segmented-control/, '外观与画布分类不再使用 SegmentedControl 切换主题或字号');
  });

  test('[业务] ShortcutGroupsList：复用单一快捷键真相源并按能力门控过滤', async () => {
    const reviewTools = await loadBundledModule(`${canvasRoot}/src/review/review-tools.jsx`, {
      shimReactDom: true,
      jsx: 'automatic',
    });
    const gate = createCapabilityGate({ serverMode: 'public-review', capabilities: ['canvas:view'] });
    const filteredGroups = filterShortcutGroups(reviewTools.resolvePlatformShortcutGroups(true), gate);
    const shortcutHtml = renderToStaticMarkup(React.createElement(reviewTools.ShortcutGroupsList, {
      groups: filteredGroups,
      className: 'global-settings-shortcuts',
    }));
    assert.match(shortcutHtml, /class="global-settings-shortcuts"/);
    assert.match(shortcutHtml, /显示全部/);
    assert.doesNotMatch(shortcutHtml, /元素编辑/, '公网只读能力门控下应过滤编辑类快捷键');
  });
});
