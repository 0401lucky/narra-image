"use client";

import { MotionConfig, motion } from "motion/react";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

import { MOTION_DURATION, MOTION_EASE } from "@/lib/motion";

import { RouteProgressBar } from "./route-progress-bar";

// 舒展克制的减速曲线：无回弹、不拖泥带水
const EASE_OUT_SOFT = MOTION_EASE.out;

// 锁定视口高度的沉浸式工作台：只做极轻淡入，不加 y 位移，避免画布/固定浮层抖动
const FULL_VIEWPORT_ROUTES = new Set(["/create", "/video"]);

export function PageTransition({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [initialPathname] = useState(pathname);
  const [hasNavigated, setHasNavigated] = useState(false);

  useEffect(() => {
    if (!hasNavigated && pathname !== initialPathname) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setHasNavigated(true);
    }
  }, [hasNavigated, initialPathname, pathname]);

  const isAdminRoute = pathname.startsWith("/admin");
  const isFullViewportPage = FULL_VIEWPORT_ROUTES.has(pathname);
  const isHomePage = pathname === "/";

  // 首次 SSR/水合零动画，不出现闪屏；仅客户端路由切换时播放轻量入场
  const shouldAnimate = hasNavigated || pathname !== initialPathname;

  const enterMotion = !shouldAnimate
    ? {
        animate: { opacity: 1, y: 0 },
        initial: false as const,
        transition: { duration: MOTION_DURATION.instant },
      }
    : isFullViewportPage || isHomePage
      ? {
          animate: { opacity: 1 },
          initial: { opacity: 0.25 },
          transition: { duration: MOTION_DURATION.fast, ease: EASE_OUT_SOFT },
        }
      : {
          animate: { opacity: 1, y: 0 },
          initial: { opacity: 0, y: 6 },
          transition: { duration: MOTION_DURATION.base, ease: EASE_OUT_SOFT },
        };

  return (
    <MotionConfig reducedMotion="user">
      <RouteProgressBar />
      {isAdminRoute ? (
        <div className="flex min-h-screen flex-col">{children}</div>
      ) : (
        <div className="page-transition-shell">
          <motion.div
            key={pathname}
            initial={enterMotion.initial}
            animate={enterMotion.animate}
            transition={enterMotion.transition}
            className={
              isFullViewportPage
                ? "flex h-[100dvh] flex-col overflow-hidden"
                : "flex min-h-screen flex-col"
            }
          >
            {children}
          </motion.div>
        </div>
      )}
    </MotionConfig>
  );
}
