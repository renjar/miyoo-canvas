import { useRef, useState } from 'react';
import { motion, useReducedMotion, useScroll, useTransform } from 'motion/react';
import { ArrowRight, Check, Copy, Terminal } from 'lucide-react';
import { useLocale } from '../i18n/LocaleContext';
import { useRouter } from '../router/RouterContext';
import { CURRENT_VERSION, EASE_PRECISE, SITE_URLS } from '../data/siteData';
import { HeroWorkbench } from '../components/HeroWorkbench';
import { WorkflowStories } from '../components/WorkflowStories';
import { BentoCapabilities } from '../components/BentoCapabilities';
import { VideoShowcaseSlot } from '../components/VideoShowcaseSlot';

const INSTALL_CMD = 'orca plugin install zhoujieh/miyoo-canvas';

export function HomePage() {
  const { isZh } = useLocale();
  const { navigate } = useRouter();
  const prefersReduced = useReducedMotion();
  const heroRef = useRef<HTMLElement>(null);
  const [copied, setCopied] = useState(false);

  const { scrollYProgress } = useScroll({
    target: heroRef,
    offset: ['start start', 'end start'],
  });
  const wbY = useTransform(scrollYProgress, [0, 1], [0, 20]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(INSTALL_CMD);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard API unavailable
    }
  };

  return (
    <main>
      {/* Band 1: Linear-style Left-Aligned Editorial Hero + Full-Span Masked Workbench */}
      <section ref={heroRef} className="hero-band" aria-labelledby="hero-title">
        <div className="site-container">
          <motion.div
            className="hero-copy"
            initial={prefersReduced ? false : { opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.55, ease: EASE_PRECISE }}
          >
            <h1 id="hero-title" className="hero-title">
              {isZh ? (
                <>
                  真实页面直接上画板
                  <br />
                  让每次评审直达代码
                </>
              ) : (
                <>
                  Live pages on canvas.
                  <br />
                  Reviews straight to code.
                </>
              )}
            </h1>

            <p className="hero-lead">
              {isZh
                ? '面向 AI Coding 的通用设计展示画布。在本地并排查看多端真实页面，点选微调样式，就地批注直派 AI 修改，并支持局域网与公网评审协作'
                : 'A live review canvas purpose-built for AI coding. Inspect multi-device routes side by side, tweak styles in place, and dispatch element-anchored feedback straight to your coding session.'}
            </p>

            <div className="hero-actions">
              <a
                href="/docs"
                className="site-btn site-btn-primary site-btn-lg"
                onClick={event => {
                  event.preventDefault();
                  navigate('/docs');
                }}
              >
                <span>{isZh ? '阅读接入文档' : 'Read the Docs'}</span>
              </a>

              <a
                href={SITE_URLS.localCanvas}
                target="_blank"
                rel="noopener noreferrer"
                className="site-link-action"
              >
                <span>{isZh ? '打开本地画布' : 'Open Local Canvas'}</span>
                <ArrowRight size={14} strokeWidth={1.75} aria-hidden="true" />
              </a>
            </div>

            <div className="hero-release-note">
              <a
                href="/changelog"
                className="hero-release-link"
                onClick={event => {
                  event.preventDefault();
                  navigate('/changelog');
                }}
              >
                <span className="hero-release-ver">{CURRENT_VERSION}</span>
                <span className="hero-release-sep" aria-hidden="true">/</span>
                <span>
                  {isZh
                    ? '本地流式语音听写与宿主无关总管底座已发布'
                    : 'Local streaming dictation and host-agnostic bot hub'}
                </span>
                <ArrowRight size={12} strokeWidth={1.75} aria-hidden="true" />
              </a>
            </div>
          </motion.div>
        </div>

        <motion.div
          className="hero-workbench-wide"
          style={prefersReduced ? undefined : { y: wbY }}
        >
          <HeroWorkbench />
        </motion.div>
      </section>

      {/* Band 2: Core Workflow — Full-Width Close-Up + 2-Column Hairline Grid */}
      <WorkflowStories />

      {/* Band 3: Hairline Cross-Grid Capabilities */}
      <BentoCapabilities />

      {/* Band 4: Video Walkthrough Slot (1px Hairline Frame) */}
      <VideoShowcaseSlot />

      {/* Band 5: Closing Action Band */}
      <section className="closing-cta-band" aria-labelledby="closing-cta-title">
        <div className="site-container closing-cta-inner">
          <div className="closing-cta-copy">
            <h2 id="closing-cta-title" className="section-heading">
              {isZh ? '装好插件，把项目铺上画布' : 'Install once. Put your live app on canvas.'}
            </h2>
            <p className="section-sub">
              {isZh
                ? '不绑定特定 Agent，兼容任意 Orca 会话。Apache-2.0 开源协议，本地数据留在本机'
                : 'Agent-agnostic and works inside any Orca session. Apache-2.0 licensed with local data staying on disk.'}
            </p>
          </div>

          <div className="closing-cmd-wrap">
            <div className="closing-cmd-row">
              <Terminal size={13} className="closing-cmd-icon" aria-hidden="true" />
              <code>{INSTALL_CMD}</code>
              <button
                type="button"
                className="closing-copy-btn"
                onClick={handleCopy}
                aria-label={isZh ? '复制安装命令' : 'Copy install command'}
              >
                {copied ? (
                  <>
                    <Check size={12} aria-hidden="true" />
                    <span>{isZh ? '已复制' : 'Copied'}</span>
                  </>
                ) : (
                  <>
                    <Copy size={12} aria-hidden="true" />
                    <span>{isZh ? '复制' : 'Copy'}</span>
                  </>
                )}
              </button>
            </div>
            <div className="closing-cta-links">
              <a
                href="/docs"
                className="site-btn site-btn-primary"
                onClick={event => {
                  event.preventDefault();
                  navigate('/docs');
                }}
              >
                <span>{isZh ? '查看完整文档' : 'Read Documentation'}</span>
              </a>
              <a
                href={SITE_URLS.githubRepo}
                target="_blank"
                rel="noopener noreferrer"
                className="site-link-action"
              >
                <span>GitHub</span>
                <ArrowRight size={13} aria-hidden="true" />
              </a>
            </div>
          </div>
        </div>
      </section>
    </main>
  );
}
