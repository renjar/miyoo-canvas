import { motion, useReducedMotion, useScroll, useSpring } from 'motion/react';

export function ScrollProgressRule() {
  const prefersReduced = useReducedMotion();
  const { scrollYProgress } = useScroll();
  const scaleX = useSpring(scrollYProgress, {
    stiffness: 240,
    damping: 32,
    restDelta: 0.001,
  });

  if (prefersReduced) {
    return null;
  }

  return (
    <motion.div
      className="scroll-progress-rule"
      style={{ scaleX }}
      aria-hidden="true"
    />
  );
}
