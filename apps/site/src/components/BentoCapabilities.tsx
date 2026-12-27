import { motion, useReducedMotion } from 'motion/react';
import { useLocale } from '../i18n/LocaleContext';
import { EASE_PRECISE } from '../data/siteData';

export function BentoCapabilities() {
  const { isZh } = useLocale();
  const prefersReduced = useReducedMotion();

  return (
    <section className="site-section" aria-labelledby="bento-heading">
      <div className="site-container">
        <header className="section-header-split">
          <h2 id="bento-heading" className="section-heading">
            {isZh ? '为高频协作打磨的每个工程细节' : 'Engineered for high-frequency review.'}
          </h2>
          <p className="section-sub">
            {isZh
              ? '全键盘单键流转、离线本地语音听写、标准 MCP 工具集与公网权限隔离，全部直接服务于评审到代码的最后一米'
              : 'Single-key shortcuts, on-device voice dictation, standard MCP tools, and passcode-protected review links built for daily shipping.'}
          </p>
        </header>

        {/* 2×2 Hairline Cross-Grid (Zero outer cards, zero shadows, 1px cross lines only) */}
        <div className="cap-grid">
          {/* Cell 1: Keyboard Command Palette */}
          <motion.article
            className="cap-cell"
            initial={prefersReduced ? false : { opacity: 0, y: 12 }}
            whileInView={prefersReduced ? undefined : { opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.2 }}
            transition={{ duration: 0.4, ease: EASE_PRECISE }}
          >
            <h3>{isZh ? '全键盘快捷键与命令流' : 'Keyboard-first command flow'}</h3>
            <p>
              {isZh
                ? '单键切换元素检查、原地落钉批注与面板收放，高频评审全程无需离开键盘'
                : 'Switch between element inspection, anchored comments, and chrome toggle with single keys.'}
            </p>
            <div className="cap-snippet cap-cmd-snippet" aria-hidden="true">
              <div className="cap-cmd-input">
                <span className="cap-kbd">⌘K</span>
                <span>{isZh ? '输入命令或切换场景…' : 'Type a command or jump to scene…'}</span>
              </div>
              <div className="cap-cmd-row active">
                <span>{isZh ? '检查并微调元素样式' : 'Inspect & tweak element styles'}</span>
                <kbd>V</kbd>
              </div>
              <div className="cap-cmd-row">
                <span>{isZh ? '在当前元素原地批注' : 'Pin comment on element'}</span>
                <kbd>C</kbd>
              </div>
              <div className="cap-cmd-row">
                <span>{isZh ? '收放两侧工作台面板' : 'Toggle surrounding panels'}</span>
                <kbd>Tab</kbd>
              </div>
            </div>
          </motion.article>

          {/* Cell 2: On-Device Voice Transcription */}
          <motion.article
            className="cap-cell"
            initial={prefersReduced ? false : { opacity: 0, y: 12 }}
            whileInView={prefersReduced ? undefined : { opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.2 }}
            transition={{ duration: 0.4, delay: 0.05, ease: EASE_PRECISE }}
          >
            <h3>{isZh ? 'Mac 本地离线流式听写' : 'On-device streaming dictation'}</h3>
            <p>
              {isZh
                ? '离线模型本机推理，边说边出字并结合热词纠错，评审时口述意见即可转为结构化修改单'
                : 'Local inference with live transcription and hotword correction. Speak review notes directly into structured tasks.'}
            </p>
            <div className="cap-snippet cap-voice-snippet" aria-hidden="true">
              <div className="cap-voice-meta">
                <span className="wb-agent-dot" />
                <span>zh-CN · fp32 · local</span>
                <span className="cap-voice-latency">42ms</span>
              </div>
              <div className="cap-voice-line">
                <span>
                  {isZh
                    ? '把顶部导航字重调轻一级，主按钮与价格小计保持基线对齐'
                    : 'Lighten the header font weight by one step and align the submit button with subtotal'}
                </span>
                <span className="cap-caret" />
              </div>
            </div>
          </motion.article>

          {/* Cell 3: MCP Tool List */}
          <motion.article
            className="cap-cell"
            initial={prefersReduced ? false : { opacity: 0, y: 12 }}
            whileInView={prefersReduced ? undefined : { opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.2 }}
            transition={{ duration: 0.4, delay: 0.08, ease: EASE_PRECISE }}
          >
            <h3>{isZh ? '20+ 标准 MCP 工具协议' : '20+ standard MCP tools'}</h3>
            <p>
              {isZh
                ? '涵盖渐进读取、批量建板、模拟代理与改动回执，不绑定特定模型，兼容任意 Orca 会话'
                : 'Progressive state reads, atomic board planning, proxy mocks, and change reporting across any Orca session.'}
            </p>
            <div className="cap-snippet cap-mcp-snippet" aria-hidden="true">
              <div className="cap-mcp-item">
                <code>miyoo_plan_boards</code>
                <span>{isZh ? '串行/并行预排画板' : 'plan slots'}</span>
              </div>
              <div className="cap-mcp-item">
                <code>miyoo_batch_mutate</code>
                <span>{isZh ? '单事务原子写入' : 'atomic write'}</span>
              </div>
              <div className="cap-mcp-item">
                <code>miyoo_get_changes</code>
                <span>{isZh ? '拉取锚点修改单' : 'read queue'}</span>
              </div>
              <div className="cap-mcp-item">
                <code>miyoo_capture_surface</code>
                <span>{isZh ? '多端截图控件树' : 'native capture'}</span>
              </div>
            </div>
          </motion.article>

          {/* Cell 4: Public Review Passcode Status */}
          <motion.article
            className="cap-cell"
            initial={prefersReduced ? false : { opacity: 0, y: 12 }}
            whileInView={prefersReduced ? undefined : { opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.2 }}
            transition={{ duration: 0.4, delay: 0.12, ease: EASE_PRECISE }}
          >
            <h3>{isZh ? '白名单公网评审与口令隔离' : 'Whitelisted review & passcode isolation'}</h3>
            <p>
              {isZh
                ? '仅对外暴露白名单快照与评论接口，本地源码与开发服严格留在内网，支持按项目独立重置口令'
                : 'Expose only whitelisted snapshots and comment endpoints while local source and dev servers stay strictly private.'}
            </p>
            <div className="cap-snippet cap-review-snippet" aria-hidden="true">
              <div className="cap-review-row">
                <span className="cap-review-k">{isZh ? '评审入口' : 'Endpoint'}</span>
                <code>review.miyoox.com/p/shop</code>
              </div>
              <div className="cap-review-row">
                <span className="cap-review-k">{isZh ? '访问口令' : 'Passcode'}</span>
                <code>••••-8492 · {isZh ? '只读' : 'read-only'}</code>
              </div>
              <div className="cap-review-row">
                <span className="cap-review-k">{isZh ? '同步状态' : 'Sync'}</span>
                <code>{isZh ? '12 画板已发布 · 3 条待拉回' : '12 boards live · 3 notes pending'}</code>
              </div>
            </div>
          </motion.article>
        </div>
      </div>
    </section>
  );
}
