import { useEffect, type MouseEvent } from 'react';
import { ScrollProgressRule } from './components/ScrollProgressRule';
import { SiteFooter } from './components/SiteFooter';
import { SiteNavbar } from './components/SiteNavbar';
import { useLocale } from './i18n/LocaleContext';
import { ChangelogPage } from './pages/ChangelogPage';
import { DocsPage } from './pages/DocsPage';
import { HomePage } from './pages/HomePage';
import { useRouter } from './router/RouterContext';

interface AppProps {
  isDark: boolean;
  onToggleTheme: (event: MouseEvent<HTMLButtonElement>) => void;
}

export default function App({ isDark, onToggleTheme }: AppProps) {
  const { route } = useRouter();
  const { isZh } = useLocale();

  useEffect(() => {
    if (route === '/docs') {
      document.title = isZh ? '使用文档 · 米由设计' : 'Docs · MiYoo Canvas';
    } else if (route === '/changelog') {
      document.title = isZh ? '更新日志 · 米由设计' : 'Changelog · MiYoo Canvas';
    } else {
      document.title = isZh
        ? '米由设计 — 面向 AI Coding 的通用设计展示画布'
        : 'MiYoo Canvas — Live Review Canvas for AI Coding';
    }
  }, [route, isZh]);

  return (
    <div className="site-root">
      <ScrollProgressRule />
      <SiteNavbar isDark={isDark} onToggleTheme={onToggleTheme} />

      {route === '/docs' ? (
        <DocsPage />
      ) : route === '/changelog' ? (
        <ChangelogPage />
      ) : (
        <HomePage />
      )}

      <SiteFooter />
    </div>
  );
}
