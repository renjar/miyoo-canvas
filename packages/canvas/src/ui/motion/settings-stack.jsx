import React, { useEffect, useRef } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';

export const SETTINGS_MOTION_SPEC = Object.freeze({
  panelEnterDuration: 0.18,
  panelExitDuration: 0.12,
  panelOffsetX: -8,
  stageEnterDuration: 0.12,
  reducedDuration: 0.06,
});

const EASE_OUT = [0.2, 0.8, 0.2, 1];
const EASE_IN = [0.4, 0, 1, 1];

/**
 * 全局设置单面板入退场动画参数：
 * - 入场首帧保持 opacity: 1（遵守毛玻璃层首帧直出规范），仅做轻微水平滑入；
 * - 退场同步淡出且更短；
 * - 减敏模式关闭位移动画，退化为极短淡入淡出。
 */
export function getSettingsPanelMotionProps({ reduced = false } = {}) {
  if (reduced) {
    return {
      initial: { opacity: 0 },
      animate: {
        opacity: 1,
        transition: { duration: SETTINGS_MOTION_SPEC.reducedDuration, ease: EASE_OUT },
      },
      exit: {
        opacity: 0,
        transition: { duration: SETTINGS_MOTION_SPEC.reducedDuration, ease: EASE_IN },
      },
    };
  }
  return {
    initial: { x: SETTINGS_MOTION_SPEC.panelOffsetX, opacity: 1 },
    animate: {
      x: 0,
      opacity: 1,
      transition: {
        x: {
          duration: SETTINGS_MOTION_SPEC.panelEnterDuration,
          ease: EASE_OUT,
        },
        opacity: { duration: 0 },
      },
    },
    exit: {
      x: SETTINGS_MOTION_SPEC.panelOffsetX,
      opacity: 0,
      transition: {
        duration: SETTINGS_MOTION_SPEC.panelExitDuration,
        ease: EASE_IN,
      },
    },
  };
}

/**
 * 右侧全局设置原生受控顶层悬浮抽屉容器：
 * - 无 Astryx Drawer / 原生 dialog 样式竞争；
 * - 透明定位宿主 + 静态透明点击关闭捕获层（无透明度渐变干扰毛玻璃重采样） + 唯一单层圆角毛玻璃面板；
 * - 内置 Escape 关闭、点击遮罩关闭、打开 rAF 延迟移焦与关闭还焦、减敏自动降级。
 */
export function SettingsPanelSurface({
  id,
  open,
  onClose,
  onExited,
  label,
  className,
  children,
  ...props
}) {
  const reduced = Boolean(useReducedMotion());
  const panelMotion = getSettingsPanelMotionProps({ reduced });
  const panelRef = useRef(null);
  const previousFocusRef = useRef(null);
  const mergedClass = ['global-settings-panel', className].filter(Boolean).join(' ');

  useEffect(() => {
    if (!open || typeof document === 'undefined') return undefined;
    previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    let focusRafId = null;
    const focusPanel = () => {
      focusRafId = null;
      const panelEl = panelRef.current;
      if (panelEl && !panelEl.contains(document.activeElement)) {
        panelEl.focus({ preventScroll: true });
      }
    };
    if (typeof requestAnimationFrame === 'function') {
      focusRafId = requestAnimationFrame(focusPanel);
    } else {
      focusPanel();
    }
    const handleKeyDown = event => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      event.stopPropagation();
      onClose?.();
    };
    document.addEventListener('keydown', handleKeyDown, true);
    return () => {
      if (focusRafId !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(focusRafId);
      }
      document.removeEventListener('keydown', handleKeyDown, true);
      const prev = previousFocusRef.current;
      previousFocusRef.current = null;
      if (prev && prev.isConnected && typeof prev.focus === 'function') {
        prev.focus({ preventScroll: true });
      }
    };
  }, [open, onClose]);

  return (
    <div
      id={id}
      className="global-settings-overlay"
      data-testid="global-settings-drawer"
      data-state={open ? 'open' : 'closing'}
    >
      <AnimatePresence onExitComplete={() => { if (!open) onExited?.(); }}>
        {open && (
          <motion.div
            key="global-settings-backdrop"
            className="global-settings-backdrop"
            data-testid="global-settings-backdrop"
            aria-hidden="true"
            initial={{ opacity: 0 }}
            animate={{
              opacity: 1,
              transition: {
                duration: reduced ? SETTINGS_MOTION_SPEC.reducedDuration : SETTINGS_MOTION_SPEC.panelEnterDuration,
                ease: EASE_OUT,
              },
            }}
            exit={{
              opacity: 0,
              transition: {
                duration: reduced ? SETTINGS_MOTION_SPEC.reducedDuration : SETTINGS_MOTION_SPEC.panelExitDuration,
                ease: EASE_IN,
              },
            }}
            onClick={() => onClose?.()}
          />
        )}
        {open && (
          <motion.section
            key="global-settings-panel"
            ref={panelRef}
            role="dialog"
            aria-modal="true"
            aria-label={label}
            tabIndex={-1}
            className={mergedClass}
            {...panelMotion}
            {...props}
          >
            {children}
          </motion.section>
        )}
      </AnimatePresence>
    </div>
  );
}

/**
 * 设置左侧分类导航项：纯静态按钮 + 轻量 CSS 填充过渡，零 layoutId / FLIP 开销。
 */
export function SettingsNavItem({
  active = false,
  icon = null,
  label,
  badge = null,
  onClick,
  testId,
  className,
  ...props
}) {
  const mergedClass = ['global-settings-nav-item', className].filter(Boolean).join(' ');
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      data-active={active || undefined}
      data-testid={testId}
      className={mergedClass}
      onClick={onClick}
      {...props}
    >
      {icon && <span className="global-settings-nav-icon" aria-hidden="true">{icon}</span>}
      <span className="global-settings-nav-label">{label}</span>
      {badge}
    </button>
  );
}

/**
 * 设置分类内容舞台：面板首次打开时首帧直出不淡入闪烁，仅在用户主动切换分类 Tab 时做极轻淡入。
 */
export function SettingsCategoryStage({ categoryKey, className, children }) {
  const reduced = Boolean(useReducedMotion());
  const initialKeyRef = useRef(categoryKey);
  const hasSwitchedRef = useRef(false);
  if (categoryKey !== initialKeyRef.current) {
    hasSwitchedRef.current = true;
  }
  const shouldFadeIn = !reduced && hasSwitchedRef.current;
  const mergedClass = ['global-settings-stage', className].filter(Boolean).join(' ');
  return (
    <motion.div
      key={categoryKey}
      className={mergedClass}
      initial={shouldFadeIn ? { opacity: 0 } : false}
      animate={{ opacity: 1 }}
      transition={shouldFadeIn ? { duration: SETTINGS_MOTION_SPEC.stageEnterDuration, ease: EASE_OUT } : { duration: 0 }}
    >
      {children}
    </motion.div>
  );
}
