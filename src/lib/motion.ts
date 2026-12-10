// 全站动效词汇表：统一缓动、时长与弹簧预设，与 globals.css 的 --motion-* 变量保持一致。
// 约定：只动画 transform / opacity；不动画 blur、backdrop-filter 或布局属性；
// 由 MotionConfig reducedMotion="user" 与 CSS prefers-reduced-motion 兜底关闭位移。
import type { Transition } from "motion/react";
import type { CSSProperties } from "react";

export const MOTION_EASE = {
  // 舒展减速：无回弹，用于入场
  out: [0.22, 1, 0.36, 1] as [number, number, number, number],
  // 对称缓动：用于状态切换
  inOut: [0.65, 0, 0.35, 1] as [number, number, number, number],
  // 快速收束：用于退场
  in: [0.4, 0, 1, 1] as [number, number, number, number],
} as const;

// 秒（Motion 单位）；CSS 侧对应 --motion-duration-*
export const MOTION_DURATION = {
  instant: 0.12,
  fast: 0.16,
  base: 0.22,
  slow: 0.32,
  reveal: 0.75,
} as const;

export const MOTION_SPRING = {
  // 胶囊/指示器跟随
  snappy: { damping: 32, stiffness: 420, type: "spring" },
  // 侧边抽屉
  panel: { damping: 30, stiffness: 300, type: "spring" },
  // 底部 sheet：略软但不回弹过度
  sheet: { damping: 30, stiffness: 280, type: "spring" },
} as const satisfies Record<string, Transition>;

export const MOTION_TRANSITION = {
  fade: { duration: MOTION_DURATION.fast, ease: "easeOut" },
  enter: { duration: MOTION_DURATION.base, ease: MOTION_EASE.out },
  exit: { duration: MOTION_DURATION.fast, ease: MOTION_EASE.in },
  slow: { duration: MOTION_DURATION.slow, ease: MOTION_EASE.out },
} as const satisfies Record<string, Transition>;

// 列表交错入场：按序号递增延迟，但封顶，避免长列表末尾等待过久
export function motionStagger(index: number, step = 0.03, max = 0.24) {
  return Math.min(Math.max(index, 0) * step, max);
}

// 为 CSS 动效原语（motion-fade-up / motion-pop / motion-fade）提供交错序号；
// 延迟上限由 globals.css 封顶，可与已有 style 合并。
export function motionIndexStyle(index: number, style?: CSSProperties): CSSProperties {
  return { ...style, ["--motion-index" as string]: Math.max(0, Math.floor(index)) };
}
