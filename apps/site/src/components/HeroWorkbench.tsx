import { useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import {
  CheckCircle2,
  Globe,
  Hand,
  Layers,
  ListTodo,
  Maximize2,
  MessageSquare,
  MessageSquarePlus,
  Monitor,
  MousePointer2,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Settings,
  SlidersHorizontal,
  Smartphone,
  Sun,
  Tablet,
  Type,
} from 'lucide-react';
import { useLocale } from '../i18n/LocaleContext';
import { EASE_PRECISE, SPRING_SNAPPY } from '../data/siteData';

type SceneKey = 'checkout' | 'onboarding' | 'settings';
type BoardKey = 'desktop' | 'mobile' | 'tablet';
type RightTabKey = 'inspector' | 'changes' | 'browser';

const SCENE_LIST: Array<{ key: SceneKey; zh: string; en: string; count: number }> = [
  { key: 'checkout', zh: '订单与结算', en: 'Checkout Flow', count: 3 },
  { key: 'onboarding', zh: '新手引导', en: 'Onboarding', count: 4 },
  { key: 'settings', zh: '偏好设置', en: 'Settings', count: 2 },
];

export function HeroWorkbench() {
  const { isZh } = useLocale();
  const prefersReduced = useReducedMotion();
  const [activeScene, setActiveScene] = useState<SceneKey>('checkout');
  const [selectedBoard, setSelectedBoard] = useState<BoardKey>('desktop');
  const [leftCollapsed, setLeftCollapsed] = useState(false);
  const [rightTab, setRightTab] = useState<RightTabKey>('inspector');

  const sceneLabel = SCENE_LIST.find(item => item.key === activeScene) ?? SCENE_LIST[0];

  const selectedSelector =
    selectedBoard === 'desktop'
      ? 'button.order-submit'
      : selectedBoard === 'mobile'
        ? 'div.confirm-sheet'
        : 'section.order-summary';

  return (
    <motion.div
      className="wb-stage"
      initial={prefersReduced ? false : { opacity: 0, y: 26, rotateX: 8 }}
      animate={{ opacity: 1, y: 0, rotateX: prefersReduced ? 0 : 3.5 }}
      transition={{ duration: 0.8, ease: EASE_PRECISE }}
    >
      <div
        className="wb-frame"
        data-left-collapsed={leftCollapsed}
        role="region"
        aria-label={isZh ? '米由设计 v0.16 工作台界面示意' : 'MiYoo Canvas workbench preview'}
      >
        {/* Upper Block: v0.16.0 Single-Track Three-Column Shell */}
        <div className="wb-upper">
          {/* Column 1: Minimalist Left Navigation Rail (228px / 48px icon rail) */}
          <aside
            className="wb-left-nav"
            data-collapsed={leftCollapsed}
            aria-label={isZh ? '工作区导航' : 'Workspace navigation'}
          >
            <div className="wb-left-header">
              {leftCollapsed ? (
                <span className="wb-left-title-rail" title={isZh ? '电商结算' : 'Shop'}>
                  {isZh ? '商' : 'S'}
                </span>
              ) : (
                <div className="wb-left-project">
                  <span className="wb-project-mark" aria-hidden="true" />
                  <span className="wb-left-project-name">
                    {isZh ? '电商结算工作区' : 'shop-checkout'}
                  </span>
                </div>
              )}
            </div>

            <div className="wb-left-top">
              <button
                type="button"
                className="wb-left-new-btn"
                data-collapsed={leftCollapsed}
                onClick={() => setActiveScene(prev => (prev === 'checkout' ? 'onboarding' : 'checkout'))}
                aria-label={isZh ? '新建场景或分屏' : 'New scene or split pane'}
              >
                <Plus size={13} strokeWidth={2} aria-hidden="true" />
                {!leftCollapsed ? <span>{isZh ? '新建' : 'New'}</span> : null}
              </button>
            </div>

            <div className="wb-left-scenes">
              {leftCollapsed ? (
                <button
                  type="button"
                  className="wb-rail-icon-btn"
                  data-active="true"
                  onClick={() => setLeftCollapsed(false)}
                  aria-label={isZh ? '展开场景列表' : 'Expand scenes'}
                  title={isZh ? sceneLabel.zh : sceneLabel.en}
                >
                  <Layers size={15} strokeWidth={1.8} aria-hidden="true" />
                </button>
              ) : (
                <>
                  <div className="wb-sidebar-kicker">{isZh ? '场景' : 'Scenes'}</div>
                  <div className="wb-scene-list">
                    {SCENE_LIST.map(scene => {
                      const active = activeScene === scene.key;
                      return (
                        <button
                          key={scene.key}
                          type="button"
                          className="wb-scene-item"
                          data-active={active}
                          onClick={() => setActiveScene(scene.key)}
                        >
                          <Layers size={12} aria-hidden="true" />
                          <span className="wb-scene-name">{isZh ? scene.zh : scene.en}</span>
                          <span className="wb-scene-count">{scene.count}</span>
                        </button>
                      );
                    })}
                  </div>
                </>
              )}
            </div>

            {/* Minimalist Left Footer Utility Strip + Collapse Toggle */}
            <div className="wb-left-footer" data-collapsed={leftCollapsed}>
              <div className="wb-left-footer-group" aria-hidden="true">
                <span className="wb-footer-icon-chip">
                  <Globe size={13} strokeWidth={1.7} />
                </span>
                <span className="wb-footer-icon-chip">
                  <Sun size={13} strokeWidth={1.7} />
                </span>
                <span className="wb-footer-icon-chip">
                  <Settings size={13} strokeWidth={1.7} />
                </span>
              </div>
              <button
                type="button"
                className="wb-collapse-btn"
                onClick={() => setLeftCollapsed(prev => !prev)}
                aria-label={
                  isZh
                    ? leftCollapsed
                      ? '展开左侧边栏'
                      : '收起左侧边栏'
                    : leftCollapsed
                      ? 'Expand sidebar'
                      : 'Collapse sidebar'
                }
                title={
                  isZh
                    ? leftCollapsed
                      ? '展开左侧边栏'
                      : '收起左侧边栏'
                    : leftCollapsed
                      ? 'Expand sidebar'
                      : 'Collapse sidebar'
                }
              >
                {leftCollapsed ? (
                  <PanelLeftOpen size={13} strokeWidth={1.8} aria-hidden="true" />
                ) : (
                  <PanelLeftClose size={13} strokeWidth={1.8} aria-hidden="true" />
                )}
              </button>
            </div>
          </aside>

          {/* Column 2 + 3: Unified Rounded Card (Canvas Stage + Multi-Tab Right Split Pane) */}
          <div className="wb-core">
            {/* Compact mobile scene header (visible only on <= 1024px) */}
            <div className="wb-mobile-bar">
              <span className="wb-mobile-scene">
                <Layers size={12} aria-hidden="true" />
                <span>{isZh ? sceneLabel.zh : sceneLabel.en}</span>
              </span>
              <span className="wb-mobile-count">
                {isZh ? `${sceneLabel.count} 个活页` : `${sceneLabel.count} live`}
              </span>
            </div>

            <div className="wb-unified-card">
              {/* Center Infinite Dot-Grid Canvas Stage */}
              <div className="wb-canvas">
                <svg className="wb-connectors" viewBox="0 0 640 390" preserveAspectRatio="none" aria-hidden="true">
                  <path
                    d="M 308 158 C 354 158, 362 108, 404 108"
                    fill="none"
                    stroke="var(--iris)"
                    strokeWidth="1.4"
                    strokeDasharray="4 4"
                    opacity="0.82"
                  />
                  <path
                    d="M 308 228 C 356 228, 366 286, 404 286"
                    fill="none"
                    stroke="var(--connector-muted)"
                    strokeWidth="1.25"
                  />
                  <circle cx="308" cy="158" r="3" fill="var(--iris)" />
                  <circle cx="404" cy="108" r="3" fill="var(--iris)" />
                  <circle cx="308" cy="228" r="2.5" fill="var(--connector-muted)" />
                  <circle cx="404" cy="286" r="2.5" fill="var(--connector-muted)" />
                </svg>

                {/* Desktop Artboard */}
                <motion.div
                  className="wb-artboard wb-artboard-desktop"
                  data-selected={selectedBoard === 'desktop'}
                  onClick={() => setSelectedBoard('desktop')}
                  whileHover={prefersReduced ? undefined : { y: -2 }}
                  transition={SPRING_SNAPPY}
                >
                  <div className="wb-artboard-head">
                    <span className="wb-device-tag">
                      <Monitor size={11} aria-hidden="true" />
                      <span>1440 × 900</span>
                    </span>
                    <span className="wb-branch-tag">main</span>
                  </div>

                  <div className="wb-mock-page">
                    <div className="wb-mock-nav">
                      <span className="wb-mock-dot" />
                      <span className="wb-mock-pill" />
                      <span className="wb-mock-pill short" />
                    </div>
                    <div className="wb-mock-grid">
                      <div className="wb-mock-card active-el">
                        <span className="wb-anchor-pin">
                          <MessageSquare size={9} aria-hidden="true" />
                          <span>1</span>
                        </span>
                        <div className="wb-mock-title" />
                        <div className="wb-mock-line" />
                        <div className="wb-mock-line short" />
                        <div className="wb-mock-cta">
                          {isZh ? '提交订单' : 'Place Order'}
                        </div>
                      </div>
                      <div className="wb-mock-summary">
                        <div className="wb-mock-row" />
                        <div className="wb-mock-row" />
                        <div className="wb-mock-row total" />
                      </div>
                    </div>
                  </div>
                </motion.div>

                {/* Mobile Artboard */}
                <motion.div
                  className="wb-artboard wb-artboard-mobile"
                  data-selected={selectedBoard === 'mobile'}
                  onClick={() => setSelectedBoard('mobile')}
                  whileHover={prefersReduced ? undefined : { y: -2 }}
                  transition={SPRING_SNAPPY}
                >
                  <div className="wb-artboard-head">
                    <span className="wb-device-tag">
                      <Smartphone size={11} aria-hidden="true" />
                      <span>iOS · 393</span>
                    </span>
                  </div>
                  <div className="wb-mock-mobile">
                    <div className="wb-mock-notch" />
                    <div className="wb-mock-sheet">
                      <div className="wb-mock-check">
                        <CheckCircle2 size={13} aria-hidden="true" />
                        <span>{isZh ? '间距已对齐' : 'Spacing OK'}</span>
                      </div>
                      <div className="wb-mock-line" />
                      <div className="wb-mock-line short" />
                      <div className="wb-mock-btn-sm" />
                    </div>
                  </div>
                </motion.div>

                {/* Tablet Artboard */}
                <motion.div
                  className="wb-artboard wb-artboard-tablet"
                  data-selected={selectedBoard === 'tablet'}
                  onClick={() => setSelectedBoard('tablet')}
                  whileHover={prefersReduced ? undefined : { y: -2 }}
                  transition={SPRING_SNAPPY}
                >
                  <div className="wb-artboard-head">
                    <span className="wb-device-tag">
                      <Tablet size={11} aria-hidden="true" />
                      <span>iPad · 834</span>
                    </span>
                  </div>
                  <div className="wb-mock-tablet">
                    <div className="wb-mock-bar" />
                    <div className="wb-mock-bar short" />
                  </div>
                </motion.div>

                {/* Live AI Presence Cursor */}
                <motion.div
                  className="wb-ai-cursor"
                  animate={
                    prefersReduced
                      ? undefined
                      : {
                          x: [0, 22, 6, 0],
                          y: [0, -12, 8, 0],
                        }
                  }
                  transition={{ duration: 8, repeat: Infinity, ease: 'easeInOut' }}
                  aria-hidden="true"
                >
                  <MousePointer2 size={13} fill="var(--iris)" stroke="var(--iris-contrast)" strokeWidth={1.6} />
                  <span>{isZh ? 'AI 协作中' : 'AI Agent'}</span>
                </motion.div>

                {/* Floating Bottom Canvas Toolbar Capsule */}
                <div className="wb-canvas-dock" aria-hidden="true">
                  <span className="wb-dock-btn">
                    <Hand size={12} strokeWidth={1.8} />
                  </span>
                  <span className="wb-dock-btn" data-active="true">
                    <MousePointer2 size={12} strokeWidth={1.8} />
                  </span>
                  <span className="wb-dock-btn">
                    <MessageSquarePlus size={12} strokeWidth={1.8} />
                  </span>
                  <span className="wb-dock-btn">
                    <Type size={12} strokeWidth={1.8} />
                  </span>
                  <span className="wb-dock-sep" />
                  <span className="wb-dock-zoom">100%</span>
                </div>
              </div>

              {/* Right Multi-Tab Elastic Split Pane (v0.16.0 WorkspaceRightPane) */}
              <aside className="wb-right-pane" aria-label={isZh ? '右侧分屏面板' : 'Right split pane'}>
                <div className="wb-right-header">
                  <div className="wb-right-tabs" role="tablist" aria-label={isZh ? '分屏标签' : 'Split pane tabs'}>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={rightTab === 'inspector'}
                      className="wb-right-tab"
                      data-active={rightTab === 'inspector'}
                      onClick={() => setRightTab('inspector')}
                    >
                      <SlidersHorizontal size={11} aria-hidden="true" />
                      <span>{isZh ? '属性' : 'Inspect'}</span>
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={rightTab === 'changes'}
                      className="wb-right-tab"
                      data-active={rightTab === 'changes'}
                      onClick={() => setRightTab('changes')}
                    >
                      <ListTodo size={11} aria-hidden="true" />
                      <span>{isZh ? '变更' : 'Queue'}</span>
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={rightTab === 'browser'}
                      className="wb-right-tab"
                      data-active={rightTab === 'browser'}
                      onClick={() => setRightTab('browser')}
                    >
                      <Globe size={11} aria-hidden="true" />
                      <span>{isZh ? '浏览' : 'Docs'}</span>
                    </button>
                  </div>
                  <div className="wb-right-actions" aria-hidden="true">
                    <span className="wb-right-action-icon">
                      <Plus size={11} />
                    </span>
                    <span className="wb-right-action-icon">
                      <Maximize2 size={10} />
                    </span>
                  </div>
                </div>

                <div className="wb-right-body">
                  {rightTab === 'inspector' ? (
                    <>
                      <div className="wb-inspector-block">
                        <div className="wb-inspector-label-row">
                          <span className="wb-inspector-label">{isZh ? '当前选中' : 'Selection'}</span>
                          <span className="wb-kbd">V</span>
                        </div>
                        <div className="wb-inspector-token">{selectedSelector}</div>
                      </div>

                      <div className="wb-inspector-block">
                        <div className="wb-inspector-label">{isZh ? '样式草稿' : 'Style Draft'}</div>
                        <div className="wb-prop-row">
                          <span>radius</span>
                          <span className="wb-prop-val">10px → 12px</span>
                        </div>
                        <div className="wb-prop-row">
                          <span>padding</span>
                          <span className="wb-prop-val">12px 20px</span>
                        </div>
                        <div className="wb-prop-row">
                          <span>gap</span>
                          <span className="wb-prop-val">8px</span>
                        </div>
                      </div>

                      <div className="wb-inspector-block wb-comment-preview">
                        <div className="wb-inspector-label">{isZh ? '锚点批注' : 'Anchored Note'}</div>
                        <p>
                          {isZh
                            ? '主按钮圆角稍微放大，并与汇总卡底边保持齐平'
                            : 'Slightly soften the primary button radius and align it with the summary card.'}
                        </p>
                        <div className="wb-comment-action">
                          <CheckCircle2 size={12} aria-hidden="true" />
                          <span>{isZh ? '已派发至会话' : 'Dispatched'}</span>
                        </div>
                      </div>
                    </>
                  ) : rightTab === 'changes' ? (
                    <div className="wb-change-list">
                      <div className="wb-change-item">
                        <div className="wb-change-head">
                          <span className="wb-change-tag">#1</span>
                          <span className="wb-change-status done">{isZh ? '已回执' : 'Reported'}</span>
                        </div>
                        <div className="wb-change-title">{isZh ? '主按钮圆角与底边对齐' : 'Primary button radius & alignment'}</div>
                        <div className="wb-change-selector">button.order-submit</div>
                      </div>
                      <div className="wb-change-item">
                        <div className="wb-change-head">
                          <span className="wb-change-tag">#2</span>
                          <span className="wb-change-status">{isZh ? '已验收' : 'Verified'}</span>
                        </div>
                        <div className="wb-change-title">{isZh ? 'iOS 确认弹窗间距收敛' : 'Tighten iOS sheet spacing'}</div>
                        <div className="wb-change-selector">div.confirm-sheet</div>
                      </div>
                    </div>
                  ) : (
                    <div className="wb-browser-pane">
                      <div className="wb-browser-url">
                        <Globe size={10} aria-hidden="true" />
                        <span>design.miyoox.com/tokens</span>
                      </div>
                      <div className="wb-browser-card">
                        <div className="wb-browser-swatch-row">
                          <span className="wb-swatch iris" />
                          <span>iris-accent</span>
                          <code>40°</code>
                        </div>
                        <div className="wb-browser-swatch-row">
                          <span className="wb-swatch paper" />
                          <span>warm-paper</span>
                          <code>#F7F3EE</code>
                        </div>
                        <div className="wb-browser-swatch-row">
                          <span className="wb-swatch obsidian" />
                          <span>obsidian-base</span>
                          <code>#0B090F</code>
                        </div>
                      </div>
                      <p className="wb-browser-caption">
                        {isZh ? '对照设计规范与真实画板同屏分栏核验' : 'Compare design tokens right alongside live artboards.'}
                      </p>
                    </div>
                  )}
                </div>
              </aside>
            </div>
          </div>
        </div>

        {/* Lower Block: v0.16.0 Full-Width 28px Status Bar */}
        <div className="wb-statusbar">
          <div className="wb-status-left">
            <span className="wb-status-item">
              <span className="wb-live-dot" aria-hidden="true" />
              <span>{isZh ? '已连接' : 'Connected'}</span>
            </span>
            <span className="wb-status-sep" aria-hidden="true" />
            <span className="wb-status-muted">
              {isZh ? `${sceneLabel.zh} · ${sceneLabel.count} 个活页` : `${sceneLabel.en} · ${sceneLabel.count} live`}
            </span>
          </div>
          <div className="wb-status-right">
            <span className="wb-agent-dot" aria-hidden="true" />
            <span>{isZh ? 'AI 助手正在处理…' : 'AI Agent working…'}</span>
          </div>
        </div>
      </div>
    </motion.div>
  );
}
