import { useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import {
  CheckCircle2,
  GitBranch,
  Globe,
  ListTodo,
  MessageSquare,
  Monitor,
  MousePointer2,
  Send,
  SlidersHorizontal,
  Smartphone,
  Tablet,
} from 'lucide-react';
import { useLocale } from '../i18n/LocaleContext';
import { EASE_PRECISE, SPRING_SNAPPY } from '../data/siteData';

const DEVICE_WIDTH: Record<'desktop' | 'tablet' | 'mobile', number> = {
  desktop: 396,
  tablet: 272,
  mobile: 186,
};

export function WorkflowStories() {
  const { isZh } = useLocale();
  const prefersReduced = useReducedMotion();
  const [viewport, setViewport] = useState<'desktop' | 'tablet' | 'mobile'>('desktop');
  const [dispatched, setDispatched] = useState(true);

  return (
    <section className="site-section" aria-labelledby="workflows-heading">
      <div className="site-container">
        <div className="section-intro">
          <span className="section-kicker">{isZh ? '核心工作流' : 'Core Workflow'}</span>
          <h2 id="workflows-heading" className="section-heading">
            {isZh ? '从真实页面到代码改动，一条闭环走完' : 'From live pixels to merged code in one loop'}
          </h2>
        </div>

        <div className="workflow-list">
          {/* Workflow 1: Multi-device live boards */}
          <motion.article
            className="workflow-row"
            initial={prefersReduced ? false : { opacity: 0, y: 22 }}
            whileInView={prefersReduced ? undefined : { opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.2 }}
            transition={{ duration: 0.55, ease: EASE_PRECISE }}
          >
            <div className="workflow-copy">
              <span className="workflow-index">01</span>
              <h3>{isZh ? '多端真实页面直接上画板对照' : 'Compare real multi-device routes side by side'}</h3>
              <p>
                {isZh
                  ? '接入本地回环服务或原生模拟器截图控件树，桌面、平板与移动端共享同一画布，并行分支可同屏比对且支持实时热更新'
                  : 'Connect loopback dev servers, mini-apps, or native simulators on one canvas. Compare feature branches live with instant hot reload.'}
              </p>
              <div className="workflow-pills" role="tablist" aria-label={isZh ? '切换预览设备' : 'Switch device viewport'}>
                <button
                  type="button"
                  role="tab"
                  aria-selected={viewport === 'desktop'}
                  className="mini-tab"
                  data-active={viewport === 'desktop'}
                  onClick={() => setViewport('desktop')}
                >
                  <Monitor size={13} aria-hidden="true" />
                  <span>{isZh ? '桌面端' : 'Desktop'}</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={viewport === 'tablet'}
                  className="mini-tab"
                  data-active={viewport === 'tablet'}
                  onClick={() => setViewport('tablet')}
                >
                  <Tablet size={13} aria-hidden="true" />
                  <span>{isZh ? '平板' : 'Tablet'}</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={viewport === 'mobile'}
                  className="mini-tab"
                  data-active={viewport === 'mobile'}
                  onClick={() => setViewport('mobile')}
                >
                  <Smartphone size={13} aria-hidden="true" />
                  <span>{isZh ? '移动端' : 'Mobile'}</span>
                </button>
              </div>
            </div>

            <div className="workflow-visual">
              <div className="wf-card">
                <div className="wf-card-top">
                  <span className="wf-badge">
                    <GitBranch size={12} aria-hidden="true" />
                    <span>feat/checkout-ui</span>
                  </span>
                  <span className="wf-status-live">
                    <span className="wb-live-dot" />
                    <span>{isZh ? '实时代理' : 'Live Proxy'}</span>
                  </span>
                </div>
                <div className="wf-device-stage">
                  <motion.div
                    className="wf-device-frame"
                    data-viewport={viewport}
                    animate={{ maxWidth: DEVICE_WIDTH[viewport] }}
                    transition={prefersReduced ? { duration: 0 } : SPRING_SNAPPY}
                  >
                    <div className="wf-device-bar">
                      <span>
                        {viewport === 'desktop'
                          ? '1440 × 900'
                          : viewport === 'tablet'
                            ? '834 × 1194'
                            : '393 × 852'}
                      </span>
                      <span className="wf-device-route">/checkout</span>
                    </div>
                    <div className="wf-device-preview" data-viewport={viewport}>
                      <div className="wf-prev-nav">
                        <span className="wf-prev-dot" />
                        <span className="wf-prev-pill" />
                        <span className="wf-prev-badge">{isZh ? '热更新' : 'HMR'}</span>
                      </div>
                      <div className="wf-prev-body">
                        <div className="wf-prev-main">
                          <div className="wf-prev-kicker" />
                          <div className="wf-prev-line" />
                          <div className="wf-prev-line short" />
                          <div className="wf-prev-cta">{isZh ? '确认支付' : 'Confirm'}</div>
                        </div>
                        {viewport !== 'mobile' ? (
                          <div className="wf-prev-side">
                            <div className="wf-prev-tile" />
                            <div className="wf-prev-tile accent" />
                          </div>
                        ) : null}
                      </div>
                    </div>
                  </motion.div>
                </div>
              </div>
            </div>
          </motion.article>

          {/* Workflow 2: Anchor comment & v0.16.0 Right Split Pane Change Queue */}
          <motion.article
            className="workflow-row workflow-row-reverse"
            initial={prefersReduced ? false : { opacity: 0, y: 22 }}
            whileInView={prefersReduced ? undefined : { opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.2 }}
            transition={{ duration: 0.55, ease: EASE_PRECISE }}
          >
            <div className="workflow-copy">
              <span className="workflow-index">02</span>
              <h3>{isZh ? '元素锚点批注直派 AI 改代码' : 'Dispatch element-anchored edits straight to AI'}</h3>
              <p>
                {isZh
                  ? '按 V 在右侧分屏微调圆角、字号与间距，按 C 原地落钉评论并附带元素选择器、样式草稿与截图附件，一键直发当前会话，改完原地验收'
                  : 'Press V to tune radius, type, or spacing in the split inspector, or C to pin comments with exact selectors and screenshots straight to your AI session.'}
              </p>
              <div className="workflow-pills">
                <button
                  type="button"
                  className="mini-tab"
                  data-active={dispatched}
                  onClick={() => setDispatched(prev => !prev)}
                >
                  <Send size={12} aria-hidden="true" />
                  <span>
                    {dispatched
                      ? isZh
                        ? '切换为待派发草稿'
                        : 'Preview draft queue'
                      : isZh
                        ? '模拟派发给 AI'
                        : 'Simulate dispatch'}
                  </span>
                </button>
              </div>
            </div>

            <div className="workflow-visual">
              <div className="wf-card wf-comment-card">
                <div className="wf-split-mini-head" aria-hidden="true">
                  <span className="wf-split-tab">
                    <SlidersHorizontal size={11} />
                    <span>{isZh ? '属性' : 'Inspect'}</span>
                  </span>
                  <span className="wf-split-tab" data-active="true">
                    <ListTodo size={11} />
                    <span>{isZh ? '变更清单' : 'Change Queue'}</span>
                  </span>
                </div>

                <div className="wf-comment-thread">
                  <div className="wf-comment-item">
                    <div className="wf-pin-badge" aria-hidden="true">
                      <MessageSquare size={12} />
                    </div>
                    <div className="wf-comment-body">
                      <div className="wf-comment-meta">
                        <span>header .cta-primary</span>
                        <span className="wf-pin-num">#1</span>
                      </div>
                      <p>
                        {isZh
                          ? '主按钮在暗色模式下对比度偏强，收束为克制的鸢尾紫强调并保持 10px 圆角'
                          : 'Soften the dark-mode contrast on the primary button and keep a 10px architectural radius.'}
                      </p>
                      <div className="wf-diff-chips">
                        <span>border-radius: 999px → 10px</span>
                        <span>padding-inline: 22px</span>
                      </div>
                    </div>
                  </div>

                  <div className="wf-dispatch-bar" data-sent={dispatched}>
                    <CheckCircle2 size={14} aria-hidden="true" />
                    <span>
                      {dispatched
                        ? isZh
                          ? '已回执并同步等待原地验收'
                          : 'Reported back and ready for in-place review'
                        : isZh
                          ? '已存为修改单草稿，按 Enter 交给 AI'
                          : 'Saved in change queue — press Enter to send'}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </motion.article>

          {/* Workflow 3: LAN / public review & multiplayer presence */}
          <motion.article
            className="workflow-row"
            initial={prefersReduced ? false : { opacity: 0, y: 22 }}
            whileInView={prefersReduced ? undefined : { opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.2 }}
            transition={{ duration: 0.55, ease: EASE_PRECISE }}
          >
            <div className="workflow-copy">
              <span className="workflow-index">03</span>
              <h3>{isZh ? '局域网与公网评审，多人光效协作' : 'Share to LAN or public review with live presence'}</h3>
              <p>
                {isZh
                  ? '一键发布白名单画板到公网评审台，设计、产品与研发免装插件打开链接即可评论、传附件与验收，随后无冲突拉回本地'
                  : 'Publish whitelisted boards to the review hub so teammates open a link, leave feedback, and verify without installing anything locally.'}
              </p>
            </div>

            <div className="workflow-visual">
              <div className="wf-card wf-presence-stage">
                <div className="wf-card-top">
                  <span className="wf-badge">
                    <Globe size={12} aria-hidden="true" />
                    <span>review.miyoox.com</span>
                  </span>
                  <span className="wf-avatars" aria-hidden="true">
                    <span className="wf-avatar">A</span>
                    <span className="wf-avatar iris">B</span>
                    <span className="wf-avatar muted">AI</span>
                  </span>
                </div>

                {/* Dedicated mini collaborative canvas stage for live reviewer cursor */}
                <div className="wf-presence-canvas" aria-hidden="true">
                  <div className="wf-presence-mini-board">
                    <span className="wf-presence-mini-bar" />
                    <span className="wf-presence-mini-bar short" />
                  </div>
                  <div className="wf-presence-mini-board active">
                    <span className="wf-presence-mini-bar" />
                    <span className="wf-presence-mini-bar short" />
                  </div>
                  <motion.div
                    className="wf-cursor-demo"
                    animate={prefersReduced ? undefined : { x: [0, 34, 12, 0], y: [0, -8, 6, 0] }}
                    transition={{ duration: 6.5, repeat: Infinity, ease: 'easeInOut' }}
                  >
                    <MousePointer2 size={12} fill="var(--iris)" stroke="var(--iris-contrast)" strokeWidth={1.6} />
                    <span>{isZh ? '协作者' : 'Reviewer'}</span>
                  </motion.div>
                </div>

                <div className="wf-sync-grid">
                  <div className="wf-sync-tile">
                    <span className="wf-sync-k">{isZh ? '白名单发布' : 'Published'}</span>
                    <span className="wf-sync-v">{isZh ? '12 画板' : '12 boards'}</span>
                  </div>
                  <div className="wf-sync-tile">
                    <span className="wf-sync-k">{isZh ? '待拉回评论' : 'Pending'}</span>
                    <span className="wf-sync-v">{isZh ? '3 条反馈' : '3 notes'}</span>
                  </div>
                  <div className="wf-sync-tile">
                    <span className="wf-sync-k">{isZh ? '验收状态' : 'Sign-off'}</span>
                    <span className="wf-sync-v iris-text">{isZh ? '已同步' : 'Synced'}</span>
                  </div>
                </div>
              </div>
            </div>
          </motion.article>
        </div>
      </div>
    </section>
  );
}
