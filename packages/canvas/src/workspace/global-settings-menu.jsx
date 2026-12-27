import React, { memo, useCallback, useEffect, useId, useImperativeHandle, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { Glyph } from '../ui/icons';
import {
  Button, HStack, IconButton, StatusDot, Switch, Text, TextInput, VStack,
} from '../ui/controls';
import { PanelHeader } from '../ui';
import { SettingsCategoryStage, SettingsNavItem, SettingsPanelSurface } from '../ui/motion';
import { ReviewAuthorEditor, ReviewAvatar } from '../review/review-author-popover';
import { normalizeAuthorName } from '../review/review-author.mjs';
import { ShortcutRowList, detectMacPlatform, resolvePlatformShortcutGroups } from '../review/review-tools';
import { INITIAL_BROWSER_STT_STATUS, browserSttStore, describeBrowserSttStatus } from '../review/voice-browser-stt.mjs';
import { describeVoiceRuntimeSource } from '../review/voice-comment-model.mjs';
import { isBrowserDictationSupported } from '../review/voice-speech-recognition.mjs';
import { projectUrl, withPageTokenHeaders } from '../canvas/project-path.mjs';
import { CANVAS_BG_PRESETS } from './canvas-background.mjs';
import { filterShortcutGroups } from './capabilities.mjs';
import { preferencesStore } from './preferences.mjs';
import { themeStore } from './theme.mjs';
import { useGlobalSettingsRuntime } from './global-settings-runtime.mjs';

export const SETTINGS_CATEGORIES = Object.freeze([
  Object.freeze({ id: 'appearance', label: '外观与画布', icon: 'SlidersHorizontal' }),
  Object.freeze({ id: 'ai-voice', label: 'AI 与语音', icon: 'Sparkles' }),
  Object.freeze({ id: 'shortcuts', label: '快捷键', icon: 'CircleHelp' }),
  Object.freeze({ id: 'profile', label: '个人资料', icon: 'User' }),
]);

export const THEME_OPTIONS = Object.freeze([
  Object.freeze({ value: 'system', label: '跟随系统' }),
  Object.freeze({ value: 'light', label: '浅色' }),
  Object.freeze({ value: 'dark', label: '深色' }),
]);

export const FONT_SIZE_OPTIONS = Object.freeze([
  Object.freeze({ value: 'standard', label: '标准' }),
  Object.freeze({ value: 'large', label: '大号' }),
  Object.freeze({ value: 'xlarge', label: '超大' }),
]);

const defaultPreferencesSnapshot = {
  fontSize: 'standard',
  canvasBg: 'default',
  hideDeviceNotch: true,
  localVoiceEnabled: true,
  commentDefaultInput: 'text',
  voiceApiConfig: { apiBaseUrl: '', apiKey: '', model: '' },
  voiceAutoPolish: true,
  voiceAutoStructure: true,
};
const defaultThemeSnapshot = { preference: 'system', mode: 'light' };

const ONLINE_BOT_STATUSES = new Set(['available', 'online', 'ready', 'active', 'idle', 'busy', 'working']);

export function filterOnlineBots(bots = []) {
  return Array.isArray(bots) ? bots.filter(bot => ONLINE_BOT_STATUSES.has(bot?.status)) : [];
}

/**
 * 全局设置唯一分组容器原语：4 个 Tab 所有分组共享同一组标题与扁平分组结构。
 */
export function SettingsGroup({ title, groupId, compact = false, testId, children }) {
  return (
    <div className="global-settings-group" data-group-id={groupId} data-testid={testId}>
      {title && <h3 className="global-settings-group-title">{title}</h3>}
      <div className={compact ? 'global-settings-card global-settings-card--compact' : 'global-settings-card'}>
        {children}
      </div>
    </div>
  );
}

const getServerPreferencesSnapshot = () => defaultPreferencesSnapshot;
const subscribePreferences = listener => (preferencesStore ? preferencesStore.subscribe(listener) : () => {});
const getPreferencesSnapshot = () => (preferencesStore ? preferencesStore.getSnapshot() : defaultPreferencesSnapshot);
const getServerThemeSnapshot = () => defaultThemeSnapshot;
const subscribeTheme = listener => (themeStore ? themeStore.subscribe(listener) : () => {});
const getThemeSnapshot = () => (themeStore ? themeStore.getSnapshot() : defaultThemeSnapshot);
const subscribeBrowserStt = listener => browserSttStore.subscribe(listener);
const getBrowserSttSnapshot = () => browserSttStore.getSnapshot();
const getServerBrowserSttSnapshot = () => INITIAL_BROWSER_STT_STATUS;

function prewarmLocalVoiceSilently() {
  if (typeof globalThis.fetch !== 'function') return;
  const headers = withPageTokenHeaders({ 'Content-Type': 'application/json' });
  for (const subpath of ['/api/voice/stream/prepare', '/api/voice/polish/prepare']) {
    void Promise.resolve(globalThis.fetch(projectUrl(subpath), {
      method: 'POST', headers, body: '{}',
    })).catch(() => {});
  }
}

function ThemePreviewMiniCanvas({ variant }) {
  return (
    <span className={`global-settings-theme-scene global-settings-theme-scene--${variant}`}>
      <span className="global-settings-theme-rail">
        <span className="global-settings-theme-rail-dot" />
        <span className="global-settings-theme-rail-line" />
        <span className="global-settings-theme-rail-line global-settings-theme-rail-line--short" />
      </span>
      <span className="global-settings-theme-canvas">
        <span className="global-settings-theme-board" />
        <span className="global-settings-theme-board global-settings-theme-board--secondary" />
      </span>
    </span>
  );
}

function ThemePreviewGraphic({ mode }) {
  if (mode === 'system') {
    return (
      <span className="global-settings-theme-preview global-settings-theme-preview--system" data-theme-preview="system" aria-hidden="true">
        <span className="global-settings-theme-half global-settings-theme-half--light">
          <span className="global-settings-theme-half-canvas">
            <span className="global-settings-theme-board" />
          </span>
        </span>
        <span className="global-settings-theme-half global-settings-theme-half--dark">
          <span className="global-settings-theme-half-canvas">
            <span className="global-settings-theme-board" />
          </span>
        </span>
      </span>
    );
  }
  return (
    <span className={`global-settings-theme-preview global-settings-theme-preview--${mode}`} data-theme-preview={mode} aria-hidden="true">
      <ThemePreviewMiniCanvas variant={mode} />
    </span>
  );
}

export function useGlobalSettingsSections({
  serverMode = 'local',
  voiceSummarizeEnabled = false,
  voiceSummarizeSource = 'none',
  voiceSttSource = 'none',
  browserStt = null,
  onSelectVoiceMode = null,
  voiceRuntimeUnsupported = false,
} = {}) {
  const themeControlId = useId();
  const fontSizeControlId = useId();
  const canvasBgControlId = useId();
  const preferences = useSyncExternalStore(subscribePreferences, getPreferencesSnapshot, getServerPreferencesSnapshot);
  const theme = useSyncExternalStore(subscribeTheme, getThemeSnapshot, getServerThemeSnapshot);
  const browserSttStatus = useSyncExternalStore(subscribeBrowserStt, getBrowserSttSnapshot, getServerBrowserSttSnapshot);
  const [sttActionBusy, setSttActionBusy] = useState(false);
  const isPublicReview = serverMode === 'public-review';

  useEffect(() => {
    if (isPublicReview) {
      browserSttStore.hydrate({ enabled: false });
      return;
    }
    if (browserStt && typeof browserStt === 'object') {
      browserSttStore.hydrate(browserStt);
    }
  }, [isPublicReview, browserStt]);

  const showCommentInputMode = !isPublicReview || Boolean(voiceSummarizeEnabled);
  const voiceApi = preferences.voiceApiConfig ?? defaultPreferencesSnapshot.voiceApiConfig;
  const browserDictationSupported = useMemo(() => isBrowserDictationSupported(), []);
  const voiceSourceHint = useMemo(() => describeVoiceRuntimeSource({
    voiceApiConfig: voiceApi,
    voiceSummarizeSource,
    voiceSttSource,
    browserDictationSupported,
    browserSttState: isPublicReview ? 'not_installed' : browserSttStatus.state,
  }), [voiceApi, voiceSummarizeSource, voiceSttSource, browserDictationSupported, isPublicReview, browserSttStatus.state]);
  const browserSttUi = useMemo(() => describeBrowserSttStatus(browserSttStatus), [browserSttStatus]);
  const showLegacyBrowserStt = browserSttStatus.enabled && voiceRuntimeUnsupported;

  return useMemo(() => {
    const list = [
      {
        id: 'theme',
        categoryId: 'appearance',
        groupId: 'appearance-display',
        groupLabel: '外观',
        label: '界面主题',
        icon: <Glyph name="Sun" size={14} />,
        content: (
          <div className="global-settings-block">
            <span id={themeControlId} className="global-settings-field-label">界面主题</span>
            <div role="radiogroup" aria-labelledby={themeControlId}
              className="global-settings-theme-grid" data-testid="global-settings-theme">
              {THEME_OPTIONS.map(option => {
                const selected = (theme.preference ?? 'system') === option.value;
                return (
                  <button key={option.value} type="button" role="radio" aria-checked={selected}
                    data-selected={selected || undefined} data-theme-option={option.value}
                    className="global-settings-choice-card global-settings-theme-card"
                    onClick={() => themeStore?.setPreference(option.value)}>
                    <ThemePreviewGraphic mode={option.value} />
                    <span className="global-settings-choice-footer">
                      <span className="global-settings-choice-label">{option.label}</span>
                      <span className="global-settings-choice-check" aria-hidden="true">
                        {selected && <Glyph name="Check" size={10} />}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        ),
      },
      {
        id: 'font-size',
        categoryId: 'appearance',
        groupId: 'appearance-display',
        groupLabel: '外观',
        label: '字体大小',
        icon: <Glyph name="Type" size={14} />,
        content: (
          <div className="global-settings-block">
            <span id={fontSizeControlId} className="global-settings-field-label">字体大小</span>
            <div role="radiogroup" aria-labelledby={fontSizeControlId}
              className="global-settings-font-grid" data-testid="global-settings-font-size">
              {FONT_SIZE_OPTIONS.map(option => {
                const selected = (preferences.fontSize ?? 'standard') === option.value;
                return (
                  <button key={option.value} type="button" role="radio" aria-checked={selected}
                    data-selected={selected || undefined} data-font-size-option={option.value}
                    className="global-settings-choice-card global-settings-font-card"
                    onClick={() => preferencesStore?.setFontSize(option.value)}>
                    <span className={`global-settings-font-sample global-settings-font-sample--${option.value}`} aria-hidden="true">
                      Aa
                    </span>
                    <span className="global-settings-choice-footer">
                      <span className="global-settings-choice-label">{option.label}</span>
                      <span className="global-settings-choice-check" aria-hidden="true">
                        {selected && <Glyph name="Check" size={10} />}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        ),
      },
      {
        id: 'canvas-bg',
        categoryId: 'appearance',
        groupId: 'appearance-canvas',
        groupLabel: '画布',
        label: '画布背景',
        icon: <Glyph name="Palette" size={14} />,
        content: (
          <div className="global-settings-block">
            <span id={canvasBgControlId} className="global-settings-field-label">背景</span>
            <div role="radiogroup" aria-labelledby={canvasBgControlId}
              className="global-settings-bg-grid" data-testid="global-settings-canvas-bg">
              {CANVAS_BG_PRESETS.map(preset => {
                const selected = (preferences.canvasBg ?? 'default') === preset.id;
                return (
                  <button key={preset.id} type="button" role="radio" aria-checked={selected}
                    data-selected={selected || undefined} data-bg={preset.id}
                    data-canvas-bg-swatch={preset.id}
                    className="global-settings-bg-swatch"
                    onClick={() => preferencesStore?.setCanvasBg(preset.id)}>
                    <span className="global-settings-bg-swatch-label">{preset.label}</span>
                    {selected && (
                      <span className="global-settings-bg-swatch-check" aria-hidden="true">
                        <Glyph name="Check" size={10} />
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        ),
      },
      {
        id: 'hide-device-notch',
        categoryId: 'appearance',
        groupId: 'appearance-canvas',
        groupLabel: '画布',
        label: '隐藏设备刘海',
        icon: <Glyph name="Smartphone" size={14} />,
        content: (
          <div className="global-settings-switch-row">
            <Switch size="sm" label="隐藏设备刘海" labelPosition="start" labelSpacing="spread" width="100%"
              data-testid="global-settings-hide-device-notch"
              value={preferences.hideDeviceNotch !== false}
              onChange={checked => preferencesStore?.setHideDeviceNotch(checked)} />
          </div>
        ),
      },
    ];

    if (showCommentInputMode) {
      list.push({
        id: 'comment-default-input',
        categoryId: 'ai-voice',
        groupId: 'ai-voice-input',
        groupLabel: '语音输入',
        groupCompact: true,
        label: '默认使用语音评论',
        icon: <Glyph name="Mic" size={14} />,
        content: (
          <div className="global-settings-switch-row">
            <Switch size="sm" label="默认使用语音评论" labelPosition="start" labelSpacing="spread" width="100%"
              data-testid="global-settings-comment-input"
              value={(preferences.commentDefaultInput ?? 'text') === 'voice'}
              onChange={checked => {
                const next = checked ? 'voice' : 'text';
                preferencesStore?.setCommentDefaultInput(next);
                if (checked && !isPublicReview && preferences.localVoiceEnabled !== false) {
                  if (typeof onSelectVoiceMode === 'function') onSelectVoiceMode();
                  else prewarmLocalVoiceSilently();
                }
              }} />
          </div>
        ),
      });
    }

    if (!isPublicReview) {
      list.push({
        id: 'voice-polish-toggles',
        categoryId: 'ai-voice',
        groupId: 'ai-voice-input',
        groupLabel: '语音输入',
        groupCompact: true,
        label: '语音转写整理',
        icon: <Glyph name="Sparkles" size={14} />,
        content: (
          <div className="global-settings-switch-stack" data-testid="global-settings-voice-toggles">
            <div className="global-settings-switch-row">
              <Switch size="sm" label="自动顺句润色" labelPosition="start" labelSpacing="spread" width="100%"
                data-testid="global-settings-voice-auto-polish"
                value={preferences.voiceAutoPolish !== false}
                onChange={checked => preferencesStore?.setVoiceAutoPolish(checked)} />
            </div>
            <div className="global-settings-switch-row">
              <Switch size="sm" label="语音后自动整理修改单" labelPosition="start" labelSpacing="spread" width="100%"
                data-testid="global-settings-voice-auto-structure"
                value={preferences.voiceAutoStructure !== false}
                onChange={checked => preferencesStore?.setVoiceAutoStructure(checked)} />
            </div>
          </div>
        ),
      });

      list.push({
        id: 'voice-api-config',
        categoryId: 'ai-voice',
        groupId: 'ai-voice-api',
        groupLabel: '个人语音 API',
        label: '个人语音 API',
        icon: <Glyph name="Settings" size={14} />,
        content: (
          <div className="global-settings-block" data-testid="global-settings-voice-api">
            <Text type="caption" color="secondary" data-testid="global-settings-voice-source">
              {voiceSourceHint}
            </Text>
            <div className="global-settings-fields-stack">
              <TextInput size="sm" width="100%" label="API 地址" placeholder="留空沿用服务端默认"
                value={voiceApi.apiBaseUrl} autoComplete="off"
                onChange={value => preferencesStore?.setVoiceApiConfig({ apiBaseUrl: value })} />
              <TextInput size="sm" width="100%" type="password" label="API Key" placeholder="仅存本机浏览器"
                value={voiceApi.apiKey} autoComplete="off"
                onChange={value => preferencesStore?.setVoiceApiConfig({ apiKey: value })} />
              <TextInput size="sm" width="100%" label="模型名" placeholder="gemini-2.5-flash"
                value={voiceApi.model} autoComplete="off"
                onChange={value => preferencesStore?.setVoiceApiConfig({ model: value })} />
            </div>
            {showLegacyBrowserStt && (
              <HStack align="center" justify="between" width="100%" gap={1}
                className="global-settings-legacy-stt" data-testid="global-settings-browser-stt">
                <VStack gap={0} className="global-settings-runtime-text">
                  <Text size="sm" weight="medium">离线高清语音模型</Text>
                  <Text type="caption" color={browserSttStatus.state === 'error' ? 'danger' : 'secondary'}
                    data-testid="global-settings-browser-stt-status">
                    {browserSttUi.detail}
                  </Text>
                </VStack>
                <Button size="sm" variant="secondary" isDisabled={sttActionBusy}
                  data-testid="global-settings-browser-stt-action"
                  onClick={() => {
                    if (sttActionBusy) return;
                    setSttActionBusy(true);
                    const run = browserSttUi.actionKind === 'cancel'
                      ? browserSttStore.cancel()
                      : browserSttUi.actionKind === 'clear'
                        ? browserSttStore.clear()
                        : browserSttStore.download();
                    void Promise.resolve(run).catch(() => {}).finally(() => setSttActionBusy(false));
                  }}>
                  {browserSttUi.actionLabel}
                </Button>
              </HStack>
            )}
          </div>
        ),
      });
    }

    return list;
  }, [
    theme.preference, preferences.fontSize, preferences.canvasBg, preferences.hideDeviceNotch,
    preferences.localVoiceEnabled, preferences.commentDefaultInput, preferences.voiceAutoPolish, preferences.voiceAutoStructure,
    themeControlId, fontSizeControlId, canvasBgControlId,
    showCommentInputMode, isPublicReview, voiceApi, voiceSourceHint, onSelectVoiceMode,
    showLegacyBrowserStt, browserSttStatus.state, browserSttUi, sttActionBusy,
  ]);
}

function BotAvatar({ bot, failed, onError }) {
  if (bot?.avatarUrl && !failed) {
    return (
      <img
        src={bot.avatarUrl}
        alt=""
        width={24}
        height={24}
        className="global-settings-bot-avatar"
        onError={onError}
      />
    );
  }
  return (
    <span className="global-settings-bot-avatar global-settings-bot-avatar--fallback" aria-hidden="true">
      <Glyph name="Sparkles" size={14} />
    </span>
  );
}

function groupCategoryItems(items) {
  const groups = [];
  const indexById = new Map();
  for (const item of items) {
    const key = item.groupId || '__default__';
    let entry = indexById.get(key);
    if (!entry) {
      entry = { id: key, label: item.groupLabel || '', compact: Boolean(item.groupCompact), items: [] };
      indexById.set(key, entry);
      groups.push(entry);
    } else if (item.groupCompact) {
      entry.compact = true;
    }
    entry.items.push(item);
  }
  return groups;
}

export function GlobalSettingsDrawerBody({
  drawerId, open, onExited, onClose, triggerLabel,
  profile, onChangeName, onSelectPreset, onUploadFile, onResetAvatar,
  sections, disabled, serverMode, capabilities,
  voiceSummarizeEnabled, voiceSummarizeSource, voiceSttSource, browserStt,
  appVersion, agentLaunch, projectId, storage,
  initialCategory = SETTINGS_CATEGORIES[0].id,
  categoryRequest = null,
  leftOffset = undefined,
}) {
  const [error, setError] = useState('');
  const [activeCategory, setActiveCategory] = useState(initialCategory);
  const [failedAvatars, setFailedAvatars] = useState(() => new Set());
  const localVoiceInputRef = useRef(null);
  const isPublicReview = serverMode === 'public-review';

  useEffect(() => {
    if (categoryRequest?.categoryId) {
      setActiveCategory(categoryRequest.categoryId);
    }
  }, [categoryRequest]);

  const runtime = useGlobalSettingsRuntime({
    open,
    active: open && activeCategory === 'ai-voice',
    isPublicReview,
    fetchBots: agentLaunch?.fetchBots ?? null,
    selectBot: agentLaunch?.selectBot ?? null,
    storage,
    projectId,
  });

  const builtInSections = useGlobalSettingsSections({
    serverMode,
    voiceSummarizeEnabled,
    voiceSummarizeSource,
    voiceSttSource,
    browserStt,
    onSelectVoiceMode: !isPublicReview ? () => { void runtime.prepareLocalVoice(); } : null,
    voiceRuntimeUnsupported: runtime.voiceSummary.isUnsupported,
  });

  const preferences = useSyncExternalStore(subscribePreferences, getPreferencesSnapshot, getServerPreferencesSnapshot);
  const prevInputModeRef = useRef(preferences.commentDefaultInput ?? 'text');

  useEffect(() => {
    const nextMode = preferences.commentDefaultInput ?? 'text';
    const prevMode = prevInputModeRef.current;
    prevInputModeRef.current = nextMode;
    if (
      open && !isPublicReview && preferences.localVoiceEnabled !== false
      && nextMode === 'voice' && prevMode !== 'voice'
    ) {
      void runtime.prepareLocalVoice();
    }
  }, [open, isPublicReview, preferences.localVoiceEnabled, preferences.commentDefaultInput, runtime.prepareLocalVoice]);

  const markAvatarFailed = useCallback(key => {
    setFailedAvatars(prev => (prev.has(key) ? prev : new Set([...prev, key])));
  }, []);

  const onlineBots = useMemo(() => filterOnlineBots(runtime.bots), [runtime.bots]);
  const localVoiceEnabled = preferences.localVoiceEnabled !== false;
  const localVoiceUnsupported = runtime.voiceSummary.isUnsupported;
  const localVoiceDownloading = runtime.voiceSummary.state === 'downloading';
  const localVoiceSwitchOn = !localVoiceUnsupported && localVoiceEnabled;
  const localVoiceProgressLabel = runtime.voiceSummary.progressPercent > 0
    ? `${runtime.voiceSummary.progressPercent}%`
    : '下载中…';

  const normalizedSections = useMemo(() => {
    const base = Array.isArray(sections)
      ? sections.filter(section => section && typeof section === 'object' && section.id)
      : builtInSections;
    const list = [...base];

    if (!isPublicReview) {
      const botSection = {
        id: 'default-bot',
        categoryId: 'ai-voice',
        groupId: 'ai-voice-bot',
        groupLabel: '协作总管',
        groupCompact: true,
        label: '默认协作 Bot',
        content: onlineBots.length > 0 ? (
          <div className="global-settings-bot-list" data-testid="global-settings-bot-list">
            {onlineBots.map(bot => {
              const selected = bot.id === runtime.activeBotId;
              const avatarKey = `${bot.host || ''}:${bot.id}`;
              return (
                <button key={avatarKey} type="button" data-selected={selected || undefined}
                  data-bot-id={bot.id} className="global-settings-bot-row"
                  onClick={() => void runtime.chooseDefaultBot(bot)}>
                  <BotAvatar bot={bot} failed={failedAvatars.has(avatarKey)} onError={() => markAvatarFailed(avatarKey)} />
                  <span className="global-settings-bot-name">{bot.name || bot.id}</span>
                  {selected && <Glyph name="Check" size={12} />}
                </button>
              );
            })}
          </div>
        ) : (
          <div className="global-settings-runtime-row" data-testid="global-settings-bot-empty">
            <HStack align="center" gap={1} className="global-settings-runtime-info">
              <span className="global-settings-bot-avatar global-settings-bot-avatar--fallback" aria-hidden="true">
                <Glyph name="Sparkles" size={14} />
              </span>
              <VStack gap={0} className="global-settings-runtime-text">
                <Text size="sm" weight="medium" maxLines={1}>随行 AI · 自动跟随当前会话</Text>
                <Text type="caption" color="secondary" maxLines={1}>未检测到在线总管</Text>
              </VStack>
            </HStack>
          </div>
        ),
      };

      const voiceRuntimeSection = {
        id: 'voice-runtime',
        categoryId: 'ai-voice',
        groupId: 'ai-voice-input',
        groupLabel: '语音输入',
        groupCompact: true,
        label: '本地实时语音',
        content: (
          <div className="global-settings-switch-row global-settings-local-voice-row" data-testid="global-settings-voice-runtime">
            <div
              className="global-settings-local-voice-meta"
              data-interactive={!localVoiceUnsupported || undefined}
              onClick={localVoiceUnsupported ? undefined : () => localVoiceInputRef.current?.click()}
            >
              <span className="global-settings-local-voice-title" data-testid="global-settings-voice-runtime-label">
                本地实时语音
              </span>
              {localVoiceUnsupported && (
                <Text type="caption" color="secondary" maxLines={1}>
                  当前设备暂不支持，自动使用浏览器听写
                </Text>
              )}
              {!localVoiceUnsupported && runtime.voiceSummary.state === 'error' && localVoiceEnabled && (
                <Text type="caption" color="danger" maxLines={1}>
                  {runtime.voiceSummary.detail}
                </Text>
              )}
            </div>
            <div className="global-settings-local-voice-control">
              {localVoiceDownloading && localVoiceSwitchOn && (
                <span className="global-settings-voice-progress" data-testid="global-settings-voice-progress">
                  <StatusDot variant="accent" isPulsing label="正在下载本地语音模型" />
                  <span>{localVoiceProgressLabel}</span>
                </span>
              )}
              <Switch ref={localVoiceInputRef} size="sm" label="本地实时语音" isLabelHidden isDisabled={localVoiceUnsupported}
                data-testid="global-settings-local-voice"
                value={localVoiceSwitchOn}
                onChange={checked => {
                  preferencesStore?.setLocalVoiceEnabled(checked);
                  if (checked && !localVoiceUnsupported && ['idle', 'partial', 'error'].includes(runtime.voiceSummary.state)) {
                    void runtime.prepareLocalVoice();
                  }
                }} />
            </div>
          </div>
        ),
      };

      const firstAiIndex = list.findIndex(item => item.categoryId === 'ai-voice');
      if (firstAiIndex >= 0) list.splice(firstAiIndex, 0, botSection, voiceRuntimeSection);
      else list.push(botSection, voiceRuntimeSection);
    }

    return list;
  }, [
    sections, builtInSections, isPublicReview,
    onlineBots, runtime.activeBotId, runtime.chooseDefaultBot,
    runtime.voiceSummary, runtime.prepareLocalVoice,
    localVoiceEnabled, localVoiceUnsupported, localVoiceDownloading, localVoiceSwitchOn, localVoiceProgressLabel,
    failedAvatars, markAvatarFailed,
  ]);

  const shortcutGroups = useMemo(
    () => (activeCategory === 'shortcuts'
      ? filterShortcutGroups(resolvePlatformShortcutGroups(detectMacPlatform()), capabilities)
      : []),
    [activeCategory, capabilities],
  );

  const normalizedVersion = typeof appVersion === 'string' ? appVersion.trim() : '';

  const categories = useMemo(() => {
    const knownCategoryIds = new Set(SETTINGS_CATEGORIES.map(item => item.id));
    const grouped = new Map(SETTINGS_CATEGORIES.map(item => [item.id, []]));
    for (const item of normalizedSections) {
      const targetId = knownCategoryIds.has(item.categoryId) ? item.categoryId : SETTINGS_CATEGORIES[0].id;
      grouped.get(targetId).push(item);
    }
    return SETTINGS_CATEGORIES.map(cat => ({
      ...cat,
      items: grouped.get(cat.id) ?? [],
    })).filter(cat => cat.id === 'shortcuts' || cat.id === 'profile' || cat.items.length > 0);
  }, [normalizedSections]);

  const activeCategoryIndex = Math.max(0, categories.findIndex(cat => cat.id === activeCategory));
  const currentCategory = categories[activeCategoryIndex] ?? categories[0] ?? {
    id: SETTINGS_CATEGORIES[0].id,
    label: SETTINGS_CATEGORIES[0].label,
    items: [],
  };

  useEffect(() => {
    if (categories.length > 0 && !categories.some(cat => cat.id === activeCategory)) {
      setActiveCategory(categories[0].id);
    }
  }, [categories, activeCategory]);

  const renderCategoryContent = () => {
    if (currentCategory.id === 'shortcuts') {
      return (
        <section className="global-settings-section" data-setting-id="shortcuts" data-testid="global-settings-shortcuts">
          {shortcutGroups.map(([group, shortcuts]) => (
            <SettingsGroup key={group} title={group} groupId={`shortcuts-${group}`} compact>
              <ShortcutRowList shortcuts={shortcuts} />
            </SettingsGroup>
          ))}
        </section>
      );
    }
    if (currentCategory.id === 'profile') {
      return (
        <section className="global-settings-section" data-setting-id="profile" data-testid="global-settings-profile-panel">
          <SettingsGroup title="身份信息" groupId="profile-identity">
            <ReviewAuthorEditor profile={profile} onChangeName={onChangeName} onSelectPreset={onSelectPreset}
              onUploadFile={onUploadFile} onResetAvatar={onResetAvatar} disabled={disabled}
              error={error} onErrorChange={setError} showHeader={false} />
          </SettingsGroup>
          {normalizedVersion && (
            <div className="global-settings-version-row" data-testid="global-settings-version-row">
              <Text type="caption" color="tertiary">版本</Text>
              <Text type="caption" color="tertiary" className="global-settings-version">
                {normalizedVersion.startsWith('v') ? normalizedVersion : `v${normalizedVersion}`}
              </Text>
            </div>
          )}
        </section>
      );
    }
    const groups = groupCategoryItems(currentCategory.items);
    return groups.length > 0 ? (
      <section className="global-settings-section" data-setting-id={currentCategory.id}>
        {groups.map(group => (
          <SettingsGroup key={group.id} title={group.label} groupId={group.id} compact={group.compact}>
            {group.items.map(section => (
              <div key={section.id} className="global-settings-card-part" data-setting-id={section.id}>
                {section.content}
              </div>
            ))}
          </SettingsGroup>
        ))}
      </section>
    ) : null;
  };

  return (
    <SettingsPanelSurface
      id={drawerId}
      open={open}
      onClose={onClose}
      onExited={onExited}
      label={triggerLabel}
      style={typeof leftOffset === 'number' ? { '--global-settings-left': `${leftOffset}px` } : undefined}
      data-testid="global-settings-panel"
    >
      <PanelHeader title={triggerLabel} onClose={onClose} />
      <div className="global-settings-main-layout">
        <nav role="tablist" aria-label="设置分类" className="global-settings-nav">
          {categories.map(cat => (
            <SettingsNavItem key={cat.id} active={cat.id === currentCategory.id}
              icon={<Glyph name={cat.icon} size={16} />} label={cat.label}
              testId={`global-settings-nav-${cat.id}`} onClick={() => setActiveCategory(cat.id)} />
          ))}
        </nav>
        <div role="tabpanel" aria-label={currentCategory.label} className="global-settings-stage-viewport">
          <SettingsCategoryStage categoryKey={currentCategory.id}>
            {renderCategoryContent()}
          </SettingsCategoryStage>
        </div>
      </div>
    </SettingsPanelSurface>
  );
}

/**
 * 左栏底部头像全局设置入口：
 * - 触发器仅保留用户头像；
 * - 关闭态零 DOM 残留与零运行时订阅，打开时通过 Portal 挂载原生受控单层左侧中型毛玻璃悬浮面板；
 * - 分类清晰编排：外观与画布 / AI 与语音 / 快捷键 / 个人资料，无任何折叠隐藏项。
 */
export const GlobalSettingsMenu = memo(function GlobalSettingsMenu({
  profile, onChangeName, onSelectPreset, onUploadFile, onResetAvatar,
  sections = null, triggerLabel = '全局设置', disabled = false,
  serverMode = 'local', capabilities = null,
  voiceSummarizeEnabled = false, voiceSummarizeSource = 'none', voiceSttSource = 'none', browserStt = null,
  appVersion = '', agentLaunch = null, projectId = null, storage = null,
  leftOffset = undefined, controllerRef = null,
}) {
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [categoryRequest, setCategoryRequest] = useState(null);
  const openRef = useRef(open);
  openRef.current = open;
  const drawerId = useId();
  const name = normalizeAuthorName(profile?.name);
  const avatar = profile?.avatar;

  const openDrawer = useCallback((categoryId = null) => {
    if (typeof categoryId === 'string' && categoryId) setCategoryRequest({ categoryId, seq: Date.now() });
    setMounted(true);
    setOpen(true);
  }, []);
  const closeDrawer = useCallback(() => setOpen(false), []);
  const handlePanelExited = useCallback(() => { if (!openRef.current) setMounted(false); }, []);
  const toggleDrawer = useCallback(() => (openRef.current ? closeDrawer() : openDrawer()), [closeDrawer, openDrawer]);
  useImperativeHandle(controllerRef, () => ({ openCategory: openDrawer, open: () => openDrawer(), close: closeDrawer }), [openDrawer, closeDrawer]);

  const portalTarget = typeof document !== 'undefined' ? document.body : null;

  return <>
    <IconButton size="sm" variant="ghost"
      className="review-author-trigger global-settings-trigger"
      data-testid="global-settings-trigger"
      label={triggerLabel} tooltip={triggerLabel}
      aria-haspopup="dialog" aria-expanded={open}
      aria-controls={mounted ? drawerId : undefined}
      onClick={toggleDrawer}
      icon={<ReviewAvatar name={name} avatar={avatar} size={20} />} />
    {mounted && portalTarget && createPortal(
      <GlobalSettingsDrawerBody
        drawerId={drawerId} open={open} onExited={handlePanelExited} onClose={closeDrawer}
        triggerLabel={triggerLabel}
        profile={profile} onChangeName={onChangeName} onSelectPreset={onSelectPreset}
        onUploadFile={onUploadFile} onResetAvatar={onResetAvatar} sections={sections} disabled={disabled}
        serverMode={serverMode} capabilities={capabilities}
        voiceSummarizeEnabled={voiceSummarizeEnabled} voiceSummarizeSource={voiceSummarizeSource}
        voiceSttSource={voiceSttSource} browserStt={browserStt}
        appVersion={appVersion} agentLaunch={agentLaunch} projectId={projectId} storage={storage}
        initialCategory={categoryRequest?.categoryId ?? SETTINGS_CATEGORIES[0].id}
        categoryRequest={categoryRequest}
        leftOffset={leftOffset} />,
      portalTarget,
    )}
  </>;
});
