import { useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { Clock, Film, Play } from 'lucide-react';
import { useLocale } from '../i18n/LocaleContext';
import { EASE_PRECISE, VIDEO_CHAPTERS } from '../data/siteData';

export function VideoShowcaseSlot() {
  const { isZh, pick } = useLocale();
  const prefersReduced = useReducedMotion();
  const [activeId, setActiveId] = useState(VIDEO_CHAPTERS[0].id);

  const activeChapter =
    VIDEO_CHAPTERS.find(chapter => chapter.id === activeId) ?? VIDEO_CHAPTERS[0];

  return (
    <section className="site-section" aria-labelledby="video-slot-heading">
      <div className="site-container">
        <div className="section-intro">
          <span className="section-kicker">{isZh ? '演示视频' : 'Product Walkthrough'}</span>
          <h2 id="video-slot-heading" className="section-heading">
            {isZh ? '完整流程演示，视频筹备中' : 'Full walkthrough video in preparation'}
          </h2>
          <p className="section-sub">
            {isZh
              ? '当前交互仍在持续打磨，本槽位已预留章节与高清封面结构，定稿后直接替换为 MP4 即可上线'
              : 'Interactions are still evolving. This slot reserves chapter controls and poster framing so an MP4 can drop in directly when finalized.'}
          </p>
        </div>

        <motion.div
          className="video-slot-shell"
          initial={prefersReduced ? false : { opacity: 0, y: 20 }}
          whileInView={prefersReduced ? undefined : { opacity: 1, y: 0 }}
          viewport={{ once: true, amount: 0.2 }}
          transition={{ duration: 0.6, ease: EASE_PRECISE }}
        >
          {/* Poster / Video swap container */}
          <div
            className="video-slot-stage"
            data-chapter={activeChapter.id}
            role="region"
            aria-label={pick(activeChapter.title)}
          >
            <div className="video-slot-backdrop" aria-hidden="true">
              <div className="vs-grid-line" />
              <div className="vs-preview-card">
                <div className="vs-preview-top">
                  <span className="wb-live-dot" />
                  <span>{pick(activeChapter.badge)}</span>
                </div>
                <div className="vs-preview-bars">
                  <div className="vs-bar wide" />
                  <div className="vs-bar" />
                  <div className="vs-bar short" />
                </div>
              </div>
            </div>

            <div className="video-slot-meta-top">
              <span className="video-badge-prep">
                <Film size={12} aria-hidden="true" />
                <span>{isZh ? '演示视频筹备中' : 'Video Coming Soon'}</span>
              </span>
              <span className="video-badge-duration">
                <Clock size={12} aria-hidden="true" />
                <span>02:35</span>
              </span>
            </div>

            <div className="video-slot-center">
              <div className="video-play-ring" aria-hidden="true">
                <Play size={22} fill="currentColor" strokeWidth={1.6} />
              </div>
              <p className="video-slot-title">{pick(activeChapter.title)}</p>
              <p className="video-slot-desc">{pick(activeChapter.summary)}</p>
            </div>
          </div>

          {/* Chapter switcher */}
          <div className="video-chapters" role="tablist" aria-label={isZh ? '视频章节' : 'Video chapters'}>
            {VIDEO_CHAPTERS.map(chapter => {
              const active = chapter.id === activeChapter.id;
              return (
                <button
                  key={chapter.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  className="video-chapter-btn"
                  data-active={active}
                  onClick={() => setActiveId(chapter.id)}
                >
                  <span className="video-chapter-time">{chapter.time}</span>
                  <span className="video-chapter-label">{pick(chapter.title)}</span>
                </button>
              );
            })}
          </div>
        </motion.div>
      </div>
    </section>
  );
}
