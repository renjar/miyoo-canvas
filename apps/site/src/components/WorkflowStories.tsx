import { useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { useLocale } from '../i18n/LocaleContext';
import { EASE_PRECISE } from '../data/siteData';

type ViewportKey = 'desktop' | 'tablet' | 'mobile';

const VIEWPORT_SPEC: Record<
  ViewportKey,
  { width: string; route: string; ruler: number[]; labelZh: string; labelEn: string }
> = {
  desktop: {
    width: '1440 × 900',
    route: 'http://127.0.0.1:3000/checkout',
    ruler: [0, 360, 720, 1080, 1440],
    labelZh: '桌面端 1440',
    labelEn: 'Desktop 1440',
  },
  tablet: {
    width: '834 × 1194',
    route: 'http://127.0.0.1:3000/checkout?layout=split',
    ruler: [0, 208, 417, 625, 834],
    labelZh: '平板 834',
    labelEn: 'Tablet 834',
  },
  mobile: {
    width: '390 × 844',
    route: 'http://127.0.0.1:3000/checkout/confirm',
    ruler: [0, 96, 195, 292, 390],
    labelZh: '移动端 390',
    labelEn: 'Mobile 390',
  },
};

export function WorkflowStories() {
  const { isZh } = useLocale();
  const prefersReduced = useReducedMotion();
  const [viewport, setViewport] = useState<ViewportKey>('desktop');
  const [dispatched, setDispatched] = useState(true);

  const spec = VIEWPORT_SPEC[viewport];

  return (
    <section className="site-section" aria-labelledby="workflows-heading">
      <div className="site-container">
        {/* Linear-style Section Header: Left Headline + Right 2-line Subtitle */}
        <header className="section-header-split">
          <h2 id="workflows-heading" className="section-heading">
            {isZh ? '从真实页面到代码改动，一条闭环走完' : 'From live pixels to merged code in one loop.'}
          </h2>
          <p className="section-sub">
            {isZh
              ? '不再在截图、聊天窗口与编辑器之间来回切换。多端活页、元素批注与公网评审在同一套工程语境下流转'
              : 'Stop bouncing between screenshots, chat threads, and your editor. Live routes, element notes, and public reviews stay in one engineering loop.'}
          </p>
        </header>

        {/* Part 1: Full-Width Close-Up — Real Viewport Ruler & Route Switcher */}
        <motion.div
          className="wf-featured"
          initial={prefersReduced ? false : { opacity: 0, y: 16 }}
          whileInView={prefersReduced ? undefined : { opacity: 1, y: 0 }}
          viewport={{ once: true, amount: 0.15 }}
          transition={{ duration: 0.5, ease: EASE_PRECISE }}
        >
          <div className="wf-featured-head">
            <div className="wf-featured-copy">
              <h3>{isZh ? '多端视口标尺与真实路由热更新' : 'Multi-device viewport rulers & live route HMR'}</h3>
              <p>
                {isZh
                  ? '直连本地回环服务或模拟器截图控件树，同屏比对不同断点与并行分支，代码保存即刻刷新'
                  : 'Connect loopback dev servers or simulator captures directly. Compare breakpoints and feature branches side by side with instant hot reload.'}
              </p>
            </div>

            <div className="wf-tab-strip" role="tablist" aria-label={isZh ? '切换视口尺寸' : 'Switch viewport'}>
              {(['desktop', 'tablet', 'mobile'] as const).map(key => {
                const active = viewport === key;
                return (
                  <button
                    key={key}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    className="wf-tab-btn"
                    data-active={active}
                    onClick={() => setViewport(key)}
                  >
                    {isZh ? VIEWPORT_SPEC[key].labelZh : VIEWPORT_SPEC[key].labelEn}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Frameless Edge-Masked Software Close-Up */}
          <div className="wf-ruler-closeup">
            <div className="wf-ruler-bar" aria-hidden="true">
              {spec.ruler.map(px => (
                <span key={px} className="wf-ruler-tick">
                  {px}
                </span>
              ))}
            </div>

            <div className="wf-route-bar">
              <div className="wf-route-left">
                <span className="wb-live-dot" aria-hidden="true" />
                <code className="wf-route-url">{spec.route}</code>
              </div>
              <div className="wf-route-right">
                <span className="wf-route-meta">feat/checkout-ui</span>
                <span className="wb-sep">·</span>
                <span className="wf-route-meta">{spec.width}</span>
              </div>
            </div>

            <div className="wf-viewport-stage" data-viewport={viewport}>
              <div className="wf-live-surface">
                <div className="wf-live-nav">
                  <span>checkout.tsx</span>
                  <span>{isZh ? '热更新 14ms' : 'HMR 14ms'}</span>
                </div>
                <div className="wf-live-columns">
                  <div className="wf-live-col">
                    <div className="wf-live-row head">
                      <span>{isZh ? '配送地址' : 'Shipping Address'}</span>
                      <span>{isZh ? '已校验' : 'Verified'}</span>
                    </div>
                    <div className="wf-live-row">
                      <span>{isZh ? '上海市徐汇区漕河泾开发区 88 号' : '88 Caohejing Park, Xuhui, Shanghai'}</span>
                    </div>
                    <div className="wf-live-row muted">
                      <span>{isZh ? '预计明日 14:00 前送达' : 'Est. delivery tomorrow by 14:00'}</span>
                    </div>
                  </div>
                  <div className="wf-live-col">
                    <div className="wf-live-row head">
                      <span>{isZh ? '费用明细' : 'Summary'}</span>
                      <span className="wb-mono">CNY</span>
                    </div>
                    <div className="wf-live-row">
                      <span>{isZh ? '商品小计' : 'Subtotal'}</span>
                      <span className="wb-mono">¥ 299.00</span>
                    </div>
                    <div className="wf-live-row">
                      <span>{isZh ? '优惠券抵扣' : 'Promo'}</span>
                      <span className="wb-mono">-¥ 20.00</span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </motion.div>

        {/* Part 2: 2-Column 1px Hairline Split Close-Ups (Zero Card Boxes) */}
        <div className="wf-split-grid">
          {/* Left Column: Element Annotation Thread + Real Git Diff */}
          <motion.article
            className="wf-split-cell"
            initial={prefersReduced ? false : { opacity: 0, y: 14 }}
            whileInView={prefersReduced ? undefined : { opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.15 }}
            transition={{ duration: 0.45, ease: EASE_PRECISE }}
          >
            <div className="wf-cell-copy">
              <h3>{isZh ? '元素批注直派 AI，改动精确到行' : 'Element notes straight to line-level diffs'}</h3>
              <p>
                {isZh
                  ? '点选任意 DOM 元素落钉留评，携带精确选择器与样式草稿直发当前会话，AI 改完后自动回执待验收'
                  : 'Pin feedback on any DOM element with exact selector context and style drafts. AI edits the source and reports back in place.'}
              </p>
            </div>

            <div className="wf-closeup-panel">
              <div className="wf-thread-block">
                <div className="wf-thread-head">
                  <span className="wf-anchor-chip">button.order-submit</span>
                  <button
                    type="button"
                    className="wf-dispatch-toggle"
                    onClick={() => setDispatched(prev => !prev)}
                  >
                    <span className="wb-agent-dot" data-active={dispatched} aria-hidden="true" />
                    <span>
                      {dispatched
                        ? isZh
                          ? '已派发 · 等待验收'
                          : 'Dispatched · Ready'
                        : isZh
                          ? '草稿 · 点击派发'
                          : 'Draft · Click to dispatch'}
                    </span>
                  </button>
                </div>
                <p className="wf-thread-body">
                  {isZh
                    ? '主按钮圆角改为 6px，内边距收紧为 8px 16px，保证与左侧价格小计对齐'
                    : 'Set primary button radius to 6px and tighten padding to 8px 16px to align with subtotal.'}
                </p>
              </div>

              <div className="wf-diff-block" aria-label={isZh ? '代码差异预览' : 'Code diff preview'}>
                <div className="wf-diff-file">src/pages/checkout/CheckoutFooter.css</div>
                <div className="wf-diff-line ctx">
                  <span className="wf-ln">41</span>
                  <code>.order-submit &#123;</code>
                </div>
                <div className="wf-diff-line del">
                  <span className="wf-ln">42</span>
                  <code>-  border-radius: 4px;</code>
                </div>
                <div className="wf-diff-line add">
                  <span className="wf-ln">42</span>
                  <code>+  border-radius: 6px;</code>
                </div>
                <div className="wf-diff-line del">
                  <span className="wf-ln">43</span>
                  <code>-  padding: 10px 20px;</code>
                </div>
                <div className="wf-diff-line add">
                  <span className="wf-ln">43</span>
                  <code>+  padding: 8px 16px;</code>
                </div>
                <div className="wf-diff-line ctx">
                  <span className="wf-ln">44</span>
                  <code>&#125;</code>
                </div>
              </div>
            </div>
          </motion.article>

          {/* Right Column: Public Review Access Bar + MCP JSON Stream */}
          <motion.article
            className="wf-split-cell"
            initial={prefersReduced ? false : { opacity: 0, y: 14 }}
            whileInView={prefersReduced ? undefined : { opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.15 }}
            transition={{ duration: 0.45, delay: 0.06, ease: EASE_PRECISE }}
          >
            <div className="wf-cell-copy">
              <h3>{isZh ? '公网只读评审与 MCP 工具流闭环' : 'Public read-only review & MCP tool stream'}</h3>
              <p>
                {isZh
                  ? '仅发布白名单画板到公网评审台，协作者免装插件按口令验收评论；本地通过标准 MCP 协议拉回修改单'
                  : 'Publish whitelisted snapshots with passcode-protected read-only access, then pull review notes directly through standard MCP calls.'}
              </p>
            </div>

            <div className="wf-closeup-panel">
              <div className="wf-access-bar">
                <span className="wf-access-url">review.miyoox.com/p/checkout</span>
                <span className="wf-access-meta">
                  {isZh ? '只读验收 · 口令保护' : 'Read-only · Passcode'}
                </span>
              </div>

              <div className="wf-mcp-stream" aria-label={isZh ? 'MCP 工具调用流' : 'MCP tool stream'}>
                <div className="wf-mcp-row">
                  <span className="wf-mcp-dir">→</span>
                  <code>miyoo_get_changes(&#123; scene: &quot;checkout&quot; &#125;)</code>
                </div>
                <div className="wf-mcp-row muted">
                  <span className="wf-mcp-dir">←</span>
                  <code>&#123; pending: 2, anchored: [&quot;button.order-submit&quot;] &#125;</code>
                </div>
                <div className="wf-mcp-row">
                  <span className="wf-mcp-dir">→</span>
                  <code>miyoo_upsert_board(&#123; id: &quot;checkout-web&quot;, status: &quot;ready&quot; &#125;)</code>
                </div>
                <div className="wf-mcp-row muted">
                  <span className="wf-mcp-dir">←</span>
                  <code>&#123; ok: true, hmrSynced: true &#125;</code>
                </div>
                <div className="wf-mcp-row">
                  <span className="wf-mcp-dir">→</span>
                  <code>miyoo_report_changes(&#123; ids: [&quot;chg_01&quot;], status: &quot;reported&quot; &#125;)</code>
                </div>
              </div>
            </div>
          </motion.article>
        </div>
      </div>
    </section>
  );
}
