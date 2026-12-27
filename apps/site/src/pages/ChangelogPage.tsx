import { motion, useReducedMotion } from 'motion/react';
import { ArrowUpRight, Sparkles, Wrench } from 'lucide-react';
import { useLocale } from '../i18n/LocaleContext';
import { CHANGELOG_RELEASES } from '../data/changelogData';
import { EASE_PRECISE, SITE_URLS } from '../data/siteData';

export function ChangelogPage() {
  const { isZh, pick } = useLocale();
  const prefersReduced = useReducedMotion();

  return (
    <main className="subpage-shell">
      <div className="site-container changelog-wrap">
        <header className="subpage-header">
          <span className="section-kicker">{isZh ? '版本演进' : 'Changelog'}</span>
          <h1>{isZh ? '更新日志' : 'Release History'}</h1>
          <p>
            {isZh
              ? '记录米由设计每次关键能力演进与体验打磨。完整历史版本可在 GitHub Releases 查阅'
              : 'Key milestones and refinements across MiYoo Canvas releases. Full archive is available on GitHub Releases.'}
          </p>
          <a
            href={SITE_URLS.githubReleases}
            target="_blank"
            rel="noopener noreferrer"
            className="site-btn site-btn-subtle"
          >
            <span>{isZh ? '前往 GitHub Releases' : 'View on GitHub'}</span>
            <ArrowUpRight size={13} aria-hidden="true" />
          </a>
        </header>

        <div className="timeline-list">
          {CHANGELOG_RELEASES.map((release, index) => {
            const isLatest = index === 0;
            return (
              <motion.article
                key={release.version}
                className="timeline-item"
                data-latest={isLatest}
                initial={prefersReduced ? false : { opacity: 0, y: 18 }}
                whileInView={prefersReduced ? undefined : { opacity: 1, y: 0 }}
                viewport={{ once: true, amount: 0.15 }}
                transition={{ duration: 0.45, delay: Math.min(index * 0.04, 0.2), ease: EASE_PRECISE }}
              >
                <div className="timeline-rail">
                  <div className="timeline-version-row">
                    <span className="timeline-version">{release.version}</span>
                    {isLatest ? (
                      <span className="timeline-latest-pill">{isZh ? '最新' : 'Latest'}</span>
                    ) : null}
                  </div>
                  <time className="timeline-date">{release.date}</time>
                </div>

                <div className="timeline-spine" aria-hidden="true">
                  <span className="timeline-node" data-latest={isLatest} />
                  {index < CHANGELOG_RELEASES.length - 1 ? <span className="timeline-line" /> : null}
                </div>

                <div className="timeline-card">
                  <h2>{pick(release.headline)}</h2>
                  <ul className="timeline-entries">
                    {release.entries.map(entry => (
                      <li key={entry.title.en} className="timeline-entry">
                        <span className="timeline-badge" data-kind={entry.kind}>
                          {entry.kind === 'feature' ? (
                            <Sparkles size={11} aria-hidden="true" />
                          ) : (
                            <Wrench size={11} aria-hidden="true" />
                          )}
                          <span>
                            {entry.kind === 'feature'
                              ? isZh
                                ? '新增'
                                : 'Feature'
                              : isZh
                                ? '优化'
                                : 'Fix'}
                          </span>
                        </span>
                        <div className="timeline-entry-body">
                          <strong>{pick(entry.title)}</strong>
                          <p>{pick(entry.detail)}</p>
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              </motion.article>
            );
          })}
        </div>
      </div>
    </main>
  );
}
