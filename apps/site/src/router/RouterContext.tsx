import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { useScrollNavigator } from '../components/SmoothScrollProvider';

export type SiteRoute = '/' | '/docs' | '/changelog';

function normalizeRoute(pathname: string): SiteRoute {
  const cleaned = pathname.replace(/\/+$/, '') || '/';
  if (cleaned === '/docs' || cleaned.startsWith('/docs/')) {
    return '/docs';
  }
  if (cleaned === '/changelog' || cleaned.startsWith('/changelog/')) {
    return '/changelog';
  }
  return '/';
}

interface RouterContextValue {
  route: SiteRoute;
  navigate: (to: SiteRoute, hash?: string) => void;
}

const RouterContext = createContext<RouterContextValue | null>(null);

export function RouterProvider({ children }: { children: ReactNode }) {
  const { scrollToTopImmediate, scrollToTarget } = useScrollNavigator();
  const [route, setRoute] = useState<SiteRoute>(() =>
    typeof window !== 'undefined' ? normalizeRoute(window.location.pathname) : '/',
  );

  const navigate = useCallback(
    (to: SiteRoute, hash?: string) => {
      if (typeof window === 'undefined') {
        return;
      }
      const next = normalizeRoute(to);
      const url = hash ? `${next}#${hash}` : next;
      if (window.location.pathname !== next || (hash && window.location.hash !== `#${hash}`)) {
        window.history.pushState(null, '', url);
      }
      setRoute(next);
      if (hash) {
        window.requestAnimationFrame(() => {
          window.requestAnimationFrame(() => scrollToTarget(`#${hash}`, -92));
        });
      } else {
        scrollToTopImmediate();
      }
    },
    [scrollToTarget, scrollToTopImmediate],
  );

  useEffect(() => {
    const onPopState = () => {
      const next = normalizeRoute(window.location.pathname);
      setRoute(next);
      if (window.location.hash) {
        window.requestAnimationFrame(() => scrollToTarget(window.location.hash, -92));
      } else {
        scrollToTopImmediate();
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [scrollToTarget, scrollToTopImmediate]);

  const value = useMemo<RouterContextValue>(() => ({ route, navigate }), [route, navigate]);

  return <RouterContext.Provider value={value}>{children}</RouterContext.Provider>;
}

export function useRouter(): RouterContextValue {
  const ctx = useContext(RouterContext);
  if (!ctx) {
    throw new Error('useRouter must be used within RouterProvider');
  }
  return ctx;
}
