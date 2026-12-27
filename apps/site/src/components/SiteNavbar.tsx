import { useEffect, useState, type MouseEvent } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { ArrowUpRight, Globe, Languages, Monitor, Moon, Sun } from 'lucide-react';
import { useLocale } from '../i18n/LocaleContext';
import { useRouter, type SiteRoute } from '../router/RouterContext';
import { SITE_URLS, SPRING_SNAPPY } from '../data/siteData';

interface SiteNavbarProps {
  isDark: boolean;
  onToggleTheme: (event: MouseEvent<HTMLButtonElement>) => void;
}

const NAV_ITEMS: Array<{ route: SiteRoute; labelZh: string; labelEn: string }> = [
  { route: '/', labelZh: '首页', labelEn: 'Home' },
  { route: '/docs', labelZh: '文档', labelEn: 'Docs' },
  { route: '/changelog', labelZh: '更新日志', labelEn: 'Changelog' },
];

export function SiteNavbar({ isDark, onToggleTheme }: SiteNavbarProps) {
  const { isZh, toggleLocale } = useLocale();
  const { route, navigate } = useRouter();
  const prefersReduced = useReducedMotion();
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 18);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const handleNav = (event: MouseEvent<HTMLAnchorElement>, target: SiteRoute) => {
    event.preventDefault();
    navigate(target);
  };

  return (
    <header className="site-header" data-scrolled={scrolled}>
      <div className="site-header-inner">
        <div className="site-nav-left">
          <a
            href="/"
            className="site-brand-link"
            aria-label={isZh ? '米由设计首页' : 'MiYoo Canvas Home'}
            onClick={event => handleNav(event, '/')}
          >
            <span className="miyoo-brand-mark" aria-hidden="true" />
            <span className="site-brand-name">
              {isZh ? '米由设计' : 'MiYoo Canvas'}
            </span>
          </a>

          <nav className="site-nav-links" aria-label={isZh ? '主导航' : 'Primary navigation'}>
            {NAV_ITEMS.map(item => {
              const active = route === item.route;
              return (
                <a
                  key={item.route}
                  href={item.route}
                  className="site-nav-link"
                  data-active={active}
                  aria-current={active ? 'page' : undefined}
                  onClick={event => handleNav(event, item.route)}
                >
                  {active ? (
                    <motion.span
                      layoutId="site-nav-active-pill"
                      className="site-nav-active-pill"
                      transition={prefersReduced ? { duration: 0 } : SPRING_SNAPPY}
                    />
                  ) : null}
                  <span className="site-nav-link-label">
                    {isZh ? item.labelZh : item.labelEn}
                  </span>
                </a>
              );
            })}
          </nav>
        </div>

        <div className="site-nav-right">
          <div className="site-utility-group">
            <button
              type="button"
              className="site-icon-btn"
              onClick={toggleLocale}
              aria-label={isZh ? 'Switch to English' : '切换为中文'}
              title={isZh ? 'Switch to English' : '切换为中文'}
            >
              <Languages size={15} strokeWidth={1.8} aria-hidden="true" />
            </button>

            <button
              type="button"
              className="site-icon-btn"
              onClick={onToggleTheme}
              aria-label={
                isZh
                  ? isDark
                    ? '切换为浅色宣纸主题'
                    : '切换为深色暗夜主题'
                  : isDark
                    ? 'Switch to light theme'
                    : 'Switch to dark theme'
              }
              title={
                isZh
                  ? isDark
                    ? '切换为浅色宣纸主题'
                    : '切换为深色暗夜主题'
                  : isDark
                    ? 'Switch to light theme'
                    : 'Switch to dark theme'
              }
            >
              {isDark ? (
                <Sun size={15} strokeWidth={1.8} aria-hidden="true" />
              ) : (
                <Moon size={15} strokeWidth={1.8} aria-hidden="true" />
              )}
            </button>
          </div>

          <div className="site-portal-entries">
            <a
              href={SITE_URLS.publicReview}
              target="_blank"
              rel="noopener noreferrer"
              className="site-btn site-btn-subtle"
            >
              <Globe size={14} strokeWidth={1.8} aria-hidden="true" />
              <span>{isZh ? '公网评审台' : 'Review Hub'}</span>
            </a>

            <a
              href={SITE_URLS.localCanvas}
              target="_blank"
              rel="noopener noreferrer"
              className="site-btn site-btn-primary"
            >
              <Monitor size={14} strokeWidth={1.9} aria-hidden="true" />
              <span>{isZh ? '打开本地画布' : 'Open Local Canvas'}</span>
              <ArrowUpRight size={13} strokeWidth={2} aria-hidden="true" />
            </a>
          </div>
        </div>
      </div>
    </header>
  );
}
