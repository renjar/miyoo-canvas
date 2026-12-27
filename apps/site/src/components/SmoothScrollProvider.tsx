import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  type ReactNode,
} from 'react';
import { ReactLenis, useLenis, type LenisRef } from 'lenis/react';
import { cancelFrame, frame, useReducedMotion } from 'motion/react';

interface ScrollNavigatorContextValue {
  scrollToTop: () => void;
  scrollToTopImmediate: () => void;
  scrollToTarget: (selector: string, offset?: number) => void;
}

const ScrollNavigatorContext = createContext<ScrollNavigatorContextValue | null>(null);

function ScrollNavigatorBridge({ children }: { children: ReactNode }) {
  const lenis = useLenis();
  const prefersReduced = useReducedMotion();

  const scrollToY = useCallback(
    (y: number, duration = 0.85) => {
      const clampedY = Math.max(0, y);
      if (lenis && !prefersReduced) {
        lenis.scrollTo(clampedY, {
          duration,
          easing: t => 1 - Math.pow(1 - t, 3),
        });
      } else {
        window.scrollTo({
          top: clampedY,
          behavior: prefersReduced ? 'auto' : 'smooth',
        });
      }
    },
    [lenis, prefersReduced],
  );

  const scrollToTop = useCallback(() => {
    scrollToY(0, 0.75);
  }, [scrollToY]);

  const scrollToTopImmediate = useCallback(() => {
    if (lenis) {
      lenis.scrollTo(0, { immediate: true });
    }
    window.scrollTo(0, 0);
  }, [lenis]);

  const scrollToTarget = useCallback(
    (selector: string, offset = -88) => {
      const target = document.querySelector<HTMLElement>(selector);
      if (!target) {
        return;
      }
      const top = target.getBoundingClientRect().top + window.scrollY + offset;
      scrollToY(top, 0.85);
    },
    [scrollToY],
  );

  const value = useMemo(
    () => ({ scrollToTop, scrollToTopImmediate, scrollToTarget }),
    [scrollToTop, scrollToTopImmediate, scrollToTarget],
  );

  return (
    <ScrollNavigatorContext.Provider value={value}>
      {children}
    </ScrollNavigatorContext.Provider>
  );
}

export function useScrollNavigator(): ScrollNavigatorContextValue {
  const ctx = useContext(ScrollNavigatorContext);
  if (!ctx) {
    throw new Error('useScrollNavigator must be used within SmoothScrollProvider');
  }
  return ctx;
}

export function SmoothScrollProvider({ children }: { children: ReactNode }) {
  const lenisRef = useRef<LenisRef>(null);
  const prefersReduced = useReducedMotion();

  useEffect(() => {
    if (prefersReduced) {
      return;
    }
    function update(data: { timestamp: number }) {
      lenisRef.current?.lenis?.raf(data.timestamp);
    }
    frame.setup(update, true);
    return () => cancelFrame(update);
  }, [prefersReduced]);

  if (prefersReduced) {
    return <ScrollNavigatorBridge>{children}</ScrollNavigatorBridge>;
  }

  return (
    <ReactLenis
      ref={lenisRef}
      root
      options={{
        autoRaf: false,
        lerp: 0.11,
        smoothWheel: true,
        touchMultiplier: 1.35,
      }}
    >
      <ScrollNavigatorBridge>{children}</ScrollNavigatorBridge>
    </ReactLenis>
  );
}
