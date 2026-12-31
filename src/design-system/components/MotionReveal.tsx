"use client";

import type { ReactNode } from "react";
import { motion, useReducedMotion } from "motion/react";
import { motion as motionTokens } from "../tokens";

export interface MotionRevealProps {
  children: ReactNode;
  delay?: number;
  y?: number;
  duration?: number;
  immediate?: boolean;
  className?: string;
}

export function MotionReveal({
  children,
  delay = 0,
  y = 12,
  duration = 0.32,
  immediate = false,
  className,
}: MotionRevealProps) {
  const shouldReduceMotion = useReducedMotion();
  const initial = shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y };
  const target = { opacity: 1, y: 0 };
  const transition = {
    duration: shouldReduceMotion ? 0.12 : duration,
    delay: shouldReduceMotion ? 0 : delay,
    ease: motionTokens.easeOut,
  };

  if (immediate) {
    return (
      <motion.div
        initial={initial}
        animate={target}
        transition={transition}
        className={className}
      >
        {children}
      </motion.div>
    );
  }

  return (
    <motion.div
      initial={initial}
      whileInView={target}
      viewport={{ once: true, amount: "some" }}
      transition={transition}
      className={className}
    >
      {children}
    </motion.div>
  );
}
