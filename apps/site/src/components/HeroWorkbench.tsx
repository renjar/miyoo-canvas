import { useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import {
  CheckCircle2,
  Folder,
  Layers,
  MessageSquare,
  Monitor,
  MousePointer2,
  Smartphone,
  Sparkles,
  Tablet,
} from 'lucide-react';
import { useLocale } from '../i18n/LocaleContext';
import { EASE_PRECISE, SPRING_SNAPPY } from '../data/siteData';

type SceneKey = 'checkout' | 'onboarding' | 'settings';

const SCENE_LIST: Array<{ key: SceneKey; zh: string; en: string; count: number }> = [
  { key: 'checkout', zh: '订单与结算', en: 'Checkout Flow', count: 3 },
  { key: 'onboarding', zh: '新手引导', en: 'Onboarding', count: 4 },
  { key: 'settings', zh: '偏好设置', en: 'Settings', count: 2 },
];

export function HeroWorkbench() {
  const { isZh } = useLocale();
  const prefersReduced = useReducedMotion();
  const [activeScene, setActiveScene] = useState<SceneKey>('checkout');
  const [selectedBoard, setSelectedBoard] = useState<'desktop' | 'mobile' | 'tablet'>('desktop');

  const sceneLabel = SCENE_LIST.find(item => item.key === activeScene)!;

  return (
    <motion.div
      className="wb-stage"
      initial={prefersReduced ? false : { opacity: 0, y: 28, rotateX: 9 }}
      animate={{ opacity: 1, y: 0, rotateX: 4 }}
      transition={{ duration: 0.85, ease: EASE_PRECISE }}
    >
      <div className="wb-frame" role="img" aria-label={isZh ? '米由设计真实工作台界面示意' : 'MiYoo Canvas interactive workbench preview'}>
        {/* Top chrome */}
        <div className="wb-topbar">
          <div className="wb-window-dots" aria-hidden="true">
            <span />
            <span />
            <span />
          </div>

          <div className="wb-address">
            <span className="wb-live-dot" />
            <span>miyoo.localhost:47631/shop/</span>
            <span className="wb-address-scene">{isZh ? sceneLabel.zh : sceneLabel.en}</span>
          </div>

          <div className="wb-topbar-meta">
            <span className="wb-chip wb-chip-iris">
              <Sparkles size={11} aria-hidden="true" />
              <span>{isZh ? 'AI 在线协作' : 'AI Live'}</span>
            </span>
            <span className="wb-chip">{isZh ? '3 个活页' : '3 live'}</span>
          </div>
        </div>

        {/* 3-pane workspace */}
        <div className="wb-body">
          {/* Left project & page tree */}
          <aside className="wb-sidebar">
            <div className="wb-sidebar-title">
              <Folder size={13} aria-hidden="true" />
              <span>{isZh ? '场景目录' : 'Scenes'}</span>
            </div>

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

            <div className="wb-sidebar-divider" />

            <div className="wb-sidebar-title">
              <Monitor size={13} aria-hidden="true" />
              <span>{isZh ? '设备画板' : 'Boards'}</span>
            </div>

            <div className="wb-board-list">
              <button
                type="button"
                className="wb-board-mini"
                data-active={selectedBoard === 'desktop'}
                onClick={() => setSelectedBoard('desktop')}
              >
                <Monitor size={12} aria-hidden="true" />
                <span>{isZh ? '桌面结算页' : 'Desktop Checkout'}</span>
              </button>
              <button
                type="button"
                className="wb-board-mini"
                data-active={selectedBoard === 'mobile'}
                onClick={() => setSelectedBoard('mobile')}
              >
                <Smartphone size={12} aria-hidden="true" />
                <span>{isZh ? 'iOS 确认弹窗' : 'iOS Confirm Sheet'}</span>
              </button>
              <button
                type="button"
                className="wb-board-mini"
                data-active={selectedBoard === 'tablet'}
                onClick={() => setSelectedBoard('tablet')}
              >
                <Tablet size={12} aria-hidden="true" />
                <span>{isZh ? '平板订单概览' : 'Tablet Summary'}</span>
              </button>
            </div>
          </aside>

          {/* Center infinite canvas with multi-device boards and anchor connectors */}
          <div className="wb-canvas">
            <svg className="wb-connectors" viewBox="0 0 680 390" preserveAspectRatio="none" aria-hidden="true">
              <path
                d="M 308 168 C 362 168, 368 138, 418 138"
                stroke="var(--iris)"
                strokeWidth="1.75"
                strokeDasharray="4 4"
                fill="none"
              />
              <circle cx="308" cy="168" r="3.5" fill="var(--iris)" />
              <circle cx="418" cy="138" r="3.5" fill="var(--iris)" />
              <path
                d="M 308 262 C 362 262, 366 286, 418 286"
                stroke="var(--connector-muted)"
                strokeWidth="1.5"
                fill="none"
              />
              <circle cx="308" cy="262" r="3" fill="var(--connector-muted)" />
              <circle cx="418" cy="286" r="3" fill="var(--connector-muted)" />
            </svg>

            {/* Desktop Board */}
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
                    <div className="wb-mock-title" />
                    <div className="wb-mock-line" />
                    <div className="wb-mock-line short" />
                    <div className="wb-mock-cta">
                      <span>{isZh ? '提交订单' : 'Place Order'}</span>
                    </div>
                    <span className="wb-anchor-pin" title={isZh ? '元素锚点批注' : 'Anchored comment'}>
                      <MessageSquare size={10} aria-hidden="true" />
                      <span>1</span>
                    </span>
                  </div>
                  <div className="wb-mock-summary">
                    <div className="wb-mock-row" />
                    <div className="wb-mock-row" />
                    <div className="wb-mock-row total" />
                  </div>
                </div>
              </div>
            </motion.div>

            {/* Mobile Board */}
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
                    <CheckCircle2 size={14} aria-hidden="true" />
                    <span>{isZh ? '已对齐间距' : 'Spacing OK'}</span>
                  </div>
                  <div className="wb-mock-line" />
                  <div className="wb-mock-line short" />
                  <div className="wb-mock-btn-sm" />
                </div>
              </div>
            </motion.div>

            {/* Tablet Board */}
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
                      x: [0, 26, 8, 0],
                      y: [0, -14, 10, 0],
                    }
              }
              transition={{ duration: 8, repeat: Infinity, ease: 'easeInOut' }}
              aria-hidden="true"
            >
              <MousePointer2 size={13} fill="var(--iris)" stroke="var(--iris-contrast)" strokeWidth={1.6} />
              <span>AI Agent</span>
            </motion.div>
          </div>

          {/* Right Inspector */}
          <aside className="wb-inspector">
            <div className="wb-inspector-head">
              <span>{isZh ? '检查器' : 'Inspector'}</span>
              <span className="wb-kbd">V</span>
            </div>

            <div className="wb-inspector-block">
              <div className="wb-inspector-label">{isZh ? '当前元素' : 'Selection'}</div>
              <div className="wb-inspector-token">
                {selectedBoard === 'desktop'
                  ? 'button.order-submit'
                  : selectedBoard === 'mobile'
                    ? 'div.confirm-sheet'
                    : 'section.order-summary'}
              </div>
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
                  ? '主按钮圆角稍微放大并保持与汇总卡底边齐平'
                  : 'Slightly soften the primary button radius and align it with the summary card.'}
              </p>
              <div className="wb-comment-action">
                <span>{isZh ? '已派发至会话' : 'Dispatched'}</span>
                <CheckCircle2 size={12} aria-hidden="true" />
              </div>
            </div>
          </aside>
        </div>
      </div>
    </motion.div>
  );
}
