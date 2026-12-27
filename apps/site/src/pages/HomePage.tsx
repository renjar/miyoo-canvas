import { useRef } from 'react';
import { motion, useReducedMotion, useScroll, useTransform } from 'motion/react';
import { ArrowRight, BookOpen, Copy, Check, Terminal } from 'lucide-react';
import { useState } from 'react';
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
  const copyY = useTransform(scrollYProgress, [0, 1], [0, -32]);
  const wbY = useTransform(scrollYProgress, [0, 1], [0, 24]);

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
      {/* Band 1: Hero + 3D Perspective Workbench */}
      <section ref={heroRef} className="hero-band" aria-labelledby="hero-title">
        <div className="hero-aura" aria-hidden="true" />
        <div className="site-container hero-inner">
          <motion.div
            className="hero-copy"
            style={prefersReduced ? undefined : { y: copyY }}
            initial={prefersReduced ? false : { opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.65, ease: EASE_PRECISE }}
          >
            <button
              type="button"
              className="hero-version-pill"
              onClick={() => navigate('/changelog')}
            >
              <span className="wb-live-dot" aria-hidden="true" />
              <span>
                {isZh ? `${CURRENT_VERSION} 已发布` : `${CURRENT_VERSION} Released`}
              </span>
              <ArrowRight size={12} aria-hidden="true" />
            </button>

            <h1 id="hero-title" className="hero-title">
              {isZh ? (
                <>
                  真实页面直接上画板
                  <br />
                  让每次评审直达代码
                </>
              ) : (
                <>
                  Live pages on canvas
                  <br />
                  Reviews straight to code
                </>
              )}
            </h1>

            <p className="hero-lead">
              {isZh
                ? '面向 AI Coding 的通用设计展示画布。在本地并排查看多端真实页面，点选微调样式，就地批注直派 AI 修改，并支持局域网与公网评审协作'
                : 'A design review canvas built for AI coding. Inspect real multi-device routes side by side, tweak styles directly, and dispatch element-anchored feedback straight to your AI session.'}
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
                <BookOpen size={15} strokeWidth={1.9} aria-hidden="true" />
                <span>{isZh ? '阅读接入文档' : 'Read the Docs'}</span>
              </a>

              <a
                href={SITE_URLS.localCanvas}
                target="_blank"
                rel="noopener noreferrer"
                className="site-btn site-btn-subtle site-btn-lg"
              >
                <span>{isZh ? '打开本地画布' : 'Open Local Canvas'}</span>
                <ArrowRight size={15} strokeWidth={1.8} aria-hidden="true" />
              </a>
            </div>
          </motion.div>

          <motion.div
            className="hero-workbench-wrap"
            style={prefersReduced ? undefined : { y: wbY }}
          >
            <HeroWorkbench />
          </motion.div>
        </div>
      </section>

      {/* Band 2: Core Workflow Stories */}
      <WorkflowStories />

      {/* Band 3: Precision Bento Capabilities */}
      <BentoCapabilities />

      {/* Band 4: Video Demo Slot (Placeholder ready for MP4) */}
      <VideoShowcaseSlot />

      {/* Band 5: Closing Action Band */}
      <section className="closing-cta-band" aria-labelledby="closing-cta-title">
        <div className="site-container closing-cta-inner">
          <div className="closing-cta-copy">
            <span className="section-kicker">{isZh ? '5 分钟上手' : 'Quick Start'}</span>
            <h2 id="closing-cta-title" className="section-heading">
              {isZh ? '装好插件，把项目铺上画布' : 'Install the plugin and bring your app onto canvas'}
            </h2>
            <p className="section-sub">
              {isZh
                ? '不绑定特定 Agent，支持任意 Orca 会话。开源采用 Apache-2.0 协议，本地数据完全留在本机'
                : 'Agent-agnostic and works inside any Orca session. Apache-2.0 licensed with local data staying on your machine.'}
            </p>
          </div>

          <div className="closing-cmd-box">
            <div className="closing-cmd-row">
              <Terminal size={14} className="closing-cmd-icon" aria-hidden="true" />
              <code>{INSTALL_CMD}</code>
              <button
                type="button"
                className="closing-copy-btn"
                onClick={handleCopy}
                aria-label={isZh ? '复制安装命令' : 'Copy install command'}
              >
                {copied ? (
                  <>
                    <Check size={13} aria-hidden="true" />
                    <span>{isZh ? '已复制' : 'Copied'}</span>
                  </>
                ) : (
                  <>
                    <Copy size={13} aria-hidden="true" />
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
                <span>{isZh ? '查看完整文档' : 'Explore Documentation'}</span>
                <ArrowRight size={14} aria-hidden="true" />
              </a>
              <a
                href={SITE_URLS.githubRepo}
                target="_blank"
                rel="noopener noreferrer"
                className="site-btn site-btn-subtle"
              >
                <span>GitHub</span>
              </a>
            </div>
          </div>
        </div>
      </section>
    </main>
  );
}
