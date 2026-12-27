import { useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import {
  Globe,
  Layers,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
} from 'lucide-react';
import { useLocale } from '../i18n/LocaleContext';
import { EASE_PRECISE } from '../data/siteData';

type SceneKey = 'checkout' | 'onboarding' | 'settings';
type BoardKey = 'desktop' | 'mobile';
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

  const selectedMeta =
    selectedBoard === 'desktop'
      ? {
          selector: 'button.order-submit',
          breadcrumb: 'main > form.checkout > footer > button.order-submit',
          size: '132 × 34',
          radius: '6px',
          padding: '8px 16px',
          fontSize: '13px / 500',
          noteZh: '主按钮圆角从 4px 调整为 6px，并与左侧价格小计基线对齐',
          noteEn: 'Adjust primary button radius from 4px to 6px and align baseline with subtotal.',
        }
      : {
          selector: 'div.confirm-sheet',
          breadcrumb: 'body > div.portal > div.confirm-sheet',
          size: '358 × 214',
          radius: '12px 12px 0 0',
          padding: '16px 20px',
          fontSize: '14px / 600',
          noteZh: '底部确认抽屉内边距收敛至 16px，减少首屏折行',
          noteEn: 'Tighten bottom sheet padding to 16px to prevent line wrapping on 390px viewports.',
        };

  return (
    <motion.div
      className="wb-stage"
      initial={prefersReduced ? false : { opacity: 0, y: 18 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.65, ease: EASE_PRECISE }}
    >
      <div
        className="wb-frame"
        data-left-collapsed={leftCollapsed}
        role="region"
        aria-label={isZh ? '米由设计工作台界面特写' : 'MiYoo Canvas workbench preview'}
      >
        {/* Upper Block: v0.16.0 Three-Column Shell */}
        <div className="wb-upper">
          {/* Column 1: Minimalist Collapsible Left Navigation Rail */}
          <aside
            className="wb-left-nav"
            data-collapsed={leftCollapsed}
            aria-label={isZh ? '工作区导航' : 'Workspace navigation'}
          >
            <div className="wb-left-header">
              {leftCollapsed ? (
                <span className="wb-left-abbr" title={isZh ? '电商结算工作区' : 'shop-checkout'}>
                  {isZh ? '商' : 'S'}
                </span>
              ) : (
                <div className="wb-left-project">
                  <span className="wb-left-project-name">
                    {isZh ? 'shop-checkout' : 'shop-checkout'}
                  </span>
                  <span className="wb-left-branch">main</span>
                </div>
              )}
              <button
                type="button"
                className="wb-icon-tiny"
                onClick={() => setLeftCollapsed(prev => !prev)}
                aria-label={
                  leftCollapsed
                    ? isZh
                      ? '展开侧栏'
                      : 'Expand sidebar'
                    : isZh
                      ? '收起侧栏'
                      : 'Collapse sidebar'
                }
              >
                {leftCollapsed ? (
                  <PanelLeftOpen size={13} strokeWidth={1.6} aria-hidden="true" />
                ) : (
                  <PanelLeftClose size={13} strokeWidth={1.6} aria-hidden="true" />
                )}
              </button>
            </div>

            {leftCollapsed ? (
              <div className="wb-left-rail-icons">
                <button
                  type="button"
                  className="wb-rail-btn"
                  data-active="true"
                  onClick={() => setLeftCollapsed(false)}
                  aria-label={isZh ? '展开场景列表' : 'Expand scenes'}
                >
                  <Layers size={14} strokeWidth={1.6} aria-hidden="true" />
                </button>
              </div>
            ) : (
              <>
                <div className="wb-left-section">
                  <div className="wb-sidebar-label">
                    <span>{isZh ? '场景' : 'Scenes'}</span>
                    <button
                      type="button"
                      className="wb-icon-tiny"
                      onClick={() => setActiveScene(prev => (prev === 'checkout' ? 'onboarding' : 'checkout'))}
                      aria-label={isZh ? '切换场景' : 'Switch scene'}
                    >
                      <Plus size={12} strokeWidth={1.7} aria-hidden="true" />
                    </button>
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
                          <span className="wb-scene-name">{isZh ? scene.zh : scene.en}</span>
                          <span className="wb-scene-count">{scene.count}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="wb-left-section wb-left-routes">
                  <div className="wb-sidebar-label">
                    <span>{isZh ? '画板列表' : 'Artboards'}</span>
                  </div>
                  <div className="wb-route-tree">
                    <button
                      type="button"
                      className="wb-route-row"
                      data-active={selectedBoard === 'desktop'}
                      onClick={() => setSelectedBoard('desktop')}
                    >
                      <span className="wb-route-path">/checkout</span>
                      <span className="wb-route-dim">1440</span>
                    </button>
                    <button
                      type="button"
                      className="wb-route-row"
                      data-active={selectedBoard === 'mobile'}
                      onClick={() => setSelectedBoard('mobile')}
                    >
                      <span className="wb-route-path">/checkout/confirm</span>
                      <span className="wb-route-dim">390</span>
                    </button>
                  </div>
                </div>
              </>
            )}
          </aside>

          {/* Column 2: Infinite Dot-Grid Canvas Stage */}
          <div className="wb-canvas">
            <div className="wb-canvas-topbar">
              <div className="wb-canvas-crumb">
                <span>{isZh ? sceneLabel.zh : sceneLabel.en}</span>
                <span className="wb-sep">/</span>
                <span className="wb-mono">http://127.0.0.1:3000/checkout</span>
              </div>
              <div className="wb-canvas-zoom">
                <span>100%</span>
                <span className="wb-sep">·</span>
                <span>HMR</span>
              </div>
            </div>

            <div className="wb-boards-plane">
              {/* Artboard 1: Desktop Live Checkout Page */}
              <div
                className="wb-artboard wb-artboard-desktop"
                data-selected={selectedBoard === 'desktop'}
                onClick={() => setSelectedBoard('desktop')}
                role="button"
                tabIndex={0}
                onKeyDown={event => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    setSelectedBoard('desktop');
                  }
                }}
              >
                <div className="wb-board-caption">
                  <span className="wb-board-title">
                    {isZh ? '订单结算 · 桌面端' : 'Checkout · Desktop'}
                  </span>
                  <span className="wb-board-dim">1440 × 900</span>
                </div>
                <div className="wb-board-body">
                  <div className="wb-app-bar">
                    <span className="wb-app-brand">ACME STORE</span>
                    <span className="wb-app-crumb">
                      {isZh ? '购物车 / 结算 / 支付' : 'Cart / Checkout / Pay'}
                    </span>
                    <span className="wb-app-id">#MY-2048</span>
                  </div>

                  <div className="wb-app-grid">
                    <div className="wb-app-main">
                      <div className="wb-app-section-head">
                        <span>{isZh ? '商品清单' : 'Order Items'}</span>
                        <span>{isZh ? '2 件' : '2 items'}</span>
                      </div>
                      <div className="wb-app-line">
                        <span>{isZh ? '机械键盘套件 · 阳极灰' : 'Mechanical Keyboard Kit · Gray'}</span>
                        <span className="wb-mono">¥ 249.00</span>
                      </div>
                      <div className="wb-app-line">
                        <span>{isZh ? 'PBT 热升华键帽 · 极简白' : 'PBT Dye-Sub Keycaps · White'}</span>
                        <span className="wb-mono">¥ 50.00</span>
                      </div>
                      <div className="wb-app-line muted">
                        <span>{isZh ? '顺丰标快配送' : 'Express Shipping'}</span>
                        <span className="wb-mono">¥ 0.00</span>
                      </div>

                      <div className="wb-app-footer">
                        <div className="wb-app-total">
                          <span className="wb-app-total-label">{isZh ? '应付总额' : 'Total'}</span>
                          <span className="wb-app-total-val">¥ 299.00</span>
                        </div>

                        {/* ONLY selected element gets the 1px violet anchor outline */}
                        <div
                          className="wb-anchor-target"
                          data-anchored={selectedBoard === 'desktop'}
                        >
                          {selectedBoard === 'desktop' ? (
                            <>
                              <span className="wb-anchor-tag">button.order-submit</span>
                              <span className="wb-anchor-handle tl" aria-hidden="true" />
                              <span className="wb-anchor-handle tr" aria-hidden="true" />
                              <span className="wb-anchor-handle bl" aria-hidden="true" />
                              <span className="wb-anchor-handle br" aria-hidden="true" />
                            </>
                          ) : null}
                          <span className="wb-mock-submit">
                            {isZh ? '提交订单' : 'Place Order'}
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Artboard 2: Mobile Live Sheet */}
              <div
                className="wb-artboard wb-artboard-mobile"
                data-selected={selectedBoard === 'mobile'}
                onClick={() => setSelectedBoard('mobile')}
                role="button"
                tabIndex={0}
                onKeyDown={event => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    setSelectedBoard('mobile');
                  }
                }}
              >
                <div className="wb-board-caption">
                  <span className="wb-board-title">{isZh ? '确认抽屉' : 'Confirm Sheet'}</span>
                  <span className="wb-board-dim">390 × 844</span>
                </div>
                <div className="wb-board-body wb-mobile-body">
                  <div className="wb-mobile-status">
                    <span>09:41</span>
                    <span className="wb-mono">5G</span>
                  </div>
                  <div className="wb-mobile-bg-rows">
                    <div className="wb-mobile-bg-line">
                      <span>#MY-2048</span>
                      <span>¥ 299.00</span>
                    </div>
                  </div>
                  <div
                    className="wb-mobile-sheet"
                    data-anchored={selectedBoard === 'mobile'}
                  >
                    {selectedBoard === 'mobile' ? (
                      <>
                        <span className="wb-anchor-tag">div.confirm-sheet</span>
                        <span className="wb-anchor-handle tl" aria-hidden="true" />
                        <span className="wb-anchor-handle tr" aria-hidden="true" />
                        <span className="wb-anchor-handle bl" aria-hidden="true" />
                        <span className="wb-anchor-handle br" aria-hidden="true" />
                      </>
                    ) : null}
                    <div className="wb-mobile-sheet-title">
                      {isZh ? '确认支付 ¥ 299.00' : 'Confirm ¥ 299.00'}
                    </div>
                    <div className="wb-mobile-sheet-meta">
                      {isZh ? '招商银行储蓄卡 (4821)' : 'Debit Card •••• 4821'}
                    </div>
                    <div className="wb-mobile-sheet-btn">
                      {isZh ? '立即支付' : 'Pay Now'}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Column 3: Right Inspector / Changes / Browser Panel */}
          <aside className="wb-right-pane" aria-label={isZh ? '检查器与变更面板' : 'Inspector panel'}>
            <div className="wb-right-tabs" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={rightTab === 'inspector'}
                className="wb-right-tab"
                data-active={rightTab === 'inspector'}
                onClick={() => setRightTab('inspector')}
              >
                {isZh ? '属性' : 'Inspect'}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={rightTab === 'changes'}
                className="wb-right-tab"
                data-active={rightTab === 'changes'}
                onClick={() => setRightTab('changes')}
              >
                {isZh ? '变更' : 'Changes'}
                <span className="wb-tab-count">2</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={rightTab === 'browser'}
                className="wb-right-tab"
                data-active={rightTab === 'browser'}
                onClick={() => setRightTab('browser')}
              >
                {isZh ? '浏览' : 'Browser'}
              </button>
            </div>

            <div className="wb-right-body">
              {rightTab === 'inspector' ? (
                <>
                  <div className="wb-inspector-block">
                    <div className="wb-inspector-label">{isZh ? 'DOM 路径' : 'Selector'}</div>
                    <div className="wb-selector-code">{selectedMeta.selector}</div>
                    <div className="wb-dom-crumb">{selectedMeta.breadcrumb}</div>
                  </div>

                  <div className="wb-inspector-block">
                    <div className="wb-inspector-label">{isZh ? '计算样式' : 'Computed'}</div>
                    <div className="wb-prop-table">
                      <div className="wb-prop-row">
                        <span>size</span>
                        <span>{selectedMeta.size}</span>
                      </div>
                      <div className="wb-prop-row">
                        <span>padding</span>
                        <span>{selectedMeta.padding}</span>
                      </div>
                      <div className="wb-prop-row">
                        <span>border-radius</span>
                        <span>{selectedMeta.radius}</span>
                      </div>
                      <div className="wb-prop-row">
                        <span>font</span>
                        <span>{selectedMeta.fontSize}</span>
                      </div>
                    </div>
                  </div>

                  <div className="wb-inspector-block">
                    <div className="wb-inspector-label">{isZh ? '锚点批注' : 'Anchored Note'}</div>
                    <p className="wb-note-text">
                      {isZh ? selectedMeta.noteZh : selectedMeta.noteEn}
                    </p>
                    <div className="wb-dispatch-status">
                      <span className="wb-agent-dot" aria-hidden="true" />
                      <span>{isZh ? '已派发至当前会话' : 'Dispatched to active session'}</span>
                    </div>
                  </div>
                </>
              ) : rightTab === 'changes' ? (
                <div className="wb-change-list">
                  <div className="wb-change-item">
                    <div className="wb-change-head">
                      <span className="wb-mono">#01</span>
                      <span className="wb-change-state">{isZh ? '已回执' : 'Reported'}</span>
                    </div>
                    <div className="wb-change-title">
                      {isZh ? '主按钮圆角与小计基线对齐' : 'Button radius & subtotal baseline'}
                    </div>
                    <div className="wb-change-selector">button.order-submit</div>
                  </div>
                  <div className="wb-change-item">
                    <div className="wb-change-head">
                      <span className="wb-mono">#02</span>
                      <span className="wb-change-state">{isZh ? '已验收' : 'Verified'}</span>
                    </div>
                    <div className="wb-change-title">
                      {isZh ? '移动端确认抽屉内边距收敛' : 'Tighten mobile sheet padding'}
                    </div>
                    <div className="wb-change-selector">div.confirm-sheet</div>
                  </div>
                </div>
              ) : (
                <div className="wb-browser-pane">
                  <div className="wb-browser-url">
                    <Globe size={11} aria-hidden="true" />
                    <span>design.miyoox.com/tokens</span>
                  </div>
                  <div className="wb-token-list">
                    <div className="wb-token-row">
                      <span className="wb-token-swatch dark" />
                      <span className="wb-token-name">surface-base</span>
                      <code>#08090A</code>
                    </div>
                    <div className="wb-token-row">
                      <span className="wb-token-swatch light" />
                      <span className="wb-token-name">ink-primary</span>
                      <code>#F7F8F8</code>
                    </div>
                    <div className="wb-token-row">
                      <span className="wb-token-swatch accent" />
                      <span className="wb-token-name">accent-anchor</span>
                      <code>#8B6CE8</code>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </aside>
        </div>

        {/* Lower Block: v0.16.0 Full-Width 28px Status Bar */}
        <div className="wb-statusbar">
          <div className="wb-status-left">
            <span className="wb-status-item">
              <span className="wb-live-dot" aria-hidden="true" />
              <span>{isZh ? '本地代理已连接' : 'Proxy connected'}</span>
            </span>
            <span className="wb-status-sep" aria-hidden="true">/</span>
            <span className="wb-status-muted">
              {isZh ? `${sceneLabel.zh} · ${sceneLabel.count} 画板` : `${sceneLabel.en} · ${sceneLabel.count} boards`}
            </span>
          </div>
          <div className="wb-status-right">
            <span className="wb-agent-dot" aria-hidden="true" />
            <span>{isZh ? 'AI 会话正在修改 button.order-submit' : 'AI editing button.order-submit'}</span>
          </div>
        </div>
      </div>
    </motion.div>
  );
}
