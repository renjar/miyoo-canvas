import { motion, useReducedMotion } from 'motion/react';
import { Keyboard, Mic, MonitorSmartphone, Plug, Sparkles } from 'lucide-react';
import { useLocale } from '../i18n/LocaleContext';
import { EASE_PRECISE } from '../data/siteData';

export function BentoCapabilities() {
  const { isZh } = useLocale();
  const prefersReduced = useReducedMotion();

  const surfaces = isZh
    ? ['Web 热更新', '微信小程序', 'iOS 模拟器', 'Android 模拟器', '鸿蒙模拟器', '内置浏览器分屏']
    : ['Web · HMR', 'Mini-App', 'iOS Simulator', 'Android', 'HarmonyOS', 'Built-in Split Browser'];

  return (
    <section className="site-section site-section-alt" aria-labelledby="bento-heading">
      <div className="site-container">
        <div className="section-intro">
          <span className="section-kicker">{isZh ? '精密能力' : 'Capabilities'}</span>
          <h2 id="bento-heading" className="section-heading">
            {isZh ? '为高频协作打磨的每个工程细节' : 'Engineered for high-frequency design review'}
          </h2>
        </div>

        <div className="bento-grid">
          {/* Card 1: Voice Companion */}
          <motion.article
            className="bento-card bento-wide"
            initial={prefersReduced ? false : { opacity: 0, y: 18 }}
            whileInView={prefersReduced ? undefined : { opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.2 }}
            transition={{ duration: 0.5, ease: EASE_PRECISE }}
          >
            <div className="bento-card-head">
              <div className="bento-icon-wrap">
                <Mic size={17} strokeWidth={1.75} aria-hidden="true" />
              </div>
              <span className="bento-meta-pill">{isZh ? '本地离线' : 'On-Device'}</span>
            </div>
            <h3>{isZh ? '语音随行听写' : 'Local Voice Companion'}</h3>
            <p>
              {isZh
                ? 'Mac 本地离线流式识别，边说边出字并结合热词纠错，点击悬浮小精灵即可口述修改意见'
                : 'On-device streaming dictation for macOS with live transcription and hotword correction right inside the floating orb.'}
            </p>
            <div className="bento-ui-voice" aria-hidden="true">
              <span className="voice-orb">
                <Sparkles size={12} strokeWidth={1.9} />
              </span>
              <div className="voice-wave">
                <span />
                <span />
                <span />
                <span />
                <span />
                <span />
              </div>
              <span className="voice-caption">
                {isZh ? '「把顶部栏字重调轻一点，保持居中对齐」' : '“Make the header label slightly lighter and centered.”'}
              </span>
            </div>
          </motion.article>

          {/* Card 2: MCP Integration */}
          <motion.article
            className="bento-card"
            initial={prefersReduced ? false : { opacity: 0, y: 18 }}
            whileInView={prefersReduced ? undefined : { opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.2 }}
            transition={{ duration: 0.5, delay: 0.06, ease: EASE_PRECISE }}
          >
            <div className="bento-card-head">
              <div className="bento-icon-wrap">
                <Plug size={17} strokeWidth={1.75} aria-hidden="true" />
              </div>
              <span className="bento-meta-pill">{isZh ? '20+ 工具' : '20+ tools'}</span>
            </div>
            <h3>{isZh ? 'MCP 标准协议接入' : 'Standard MCP Tools'}</h3>
            <p>
              {isZh
                ? '内置 20+ 渐进读写、批量建板与回执工具，兼容任意 Orca Agent 会话'
                : '20+ progressive MCP tools for planning boards, reading changes, and reporting edits across any Orca session.'}
            </p>
            <div className="bento-ui-code">
              <code>miyoo_plan_boards</code>
              <code>miyoo_batch_mutate</code>
              <code>miyoo_get_changes</code>
            </div>
          </motion.article>

          {/* Card 3: Shortcut Panel */}
          <motion.article
            className="bento-card"
            initial={prefersReduced ? false : { opacity: 0, y: 18 }}
            whileInView={prefersReduced ? undefined : { opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.2 }}
            transition={{ duration: 0.5, delay: 0.12, ease: EASE_PRECISE }}
          >
            <div className="bento-card-head">
              <div className="bento-icon-wrap">
                <Keyboard size={17} strokeWidth={1.75} aria-hidden="true" />
              </div>
            </div>
            <h3>{isZh ? '全键盘快捷键面板' : 'Keyboard-First Flow'}</h3>
            <p>
              {isZh
                ? '全站单键切换检查、评论与收放面板，按 ? 随时呼出完整映射'
                : 'Single-key shortcuts for inspection, comments, and panel chrome. Press ? anytime for the guide.'}
            </p>
            <div className="bento-ui-keys">
              <div><kbd>V</kbd><span>{isZh ? '检查' : 'Inspect'}</span></div>
              <div><kbd>C</kbd><span>{isZh ? '批注' : 'Comment'}</span></div>
              <div><kbd>Tab</kbd><span>{isZh ? '收放' : 'Chrome'}</span></div>
              <div><kbd>?</kbd><span>{isZh ? '帮助' : 'Help'}</span></div>
            </div>
          </motion.article>

          {/* Card 4: Multi-device Live Preview */}
          <motion.article
            className="bento-card bento-wide"
            initial={prefersReduced ? false : { opacity: 0, y: 18 }}
            whileInView={prefersReduced ? undefined : { opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.2 }}
            transition={{ duration: 0.5, delay: 0.18, ease: EASE_PRECISE }}
          >
            <div className="bento-card-head">
              <div className="bento-icon-wrap">
                <MonitorSmartphone size={17} strokeWidth={1.75} aria-hidden="true" />
              </div>
              <span className="bento-meta-pill">{isZh ? '全端同屏' : 'All Surfaces'}</span>
            </div>
            <h3>{isZh ? '多端实时预览容器' : 'Multi-Surface Live Previews'}</h3>
            <p>
              {isZh
                ? 'Web 活页代理、微信小程序池、原生模拟器与内置浏览器分屏统一纳管，一处核对全端体验'
                : 'Web live proxies, mini-app pools, native simulators, and built-in split browsers unified inside a single review canvas.'}
            </p>
            <div className="bento-ui-surfaces">
              {surfaces.map(label => (
                <span key={label} className="surface-tag">
                  {label}
                </span>
              ))}
            </div>
          </motion.article>
        </div>
      </div>
    </section>
  );
}
