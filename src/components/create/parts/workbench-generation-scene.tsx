"use client";

import { useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";

import { WORKBENCH_ILLUSTRATIONS } from "../constants";
import { WorkbenchGenerationArt } from "./workbench-generation-art";
import { createGenerationMotion } from "./workbench-generation-motion";
import styles from "./workbench-generation-scene.module.css";

type WorkbenchGenerationSceneProps = {
  recordId: string;
  index: number;
  total: number;
  active: boolean;
  reducedMotion: boolean;
  phase: "waiting" | "cancelling" | "loading" | "revealing";
  delayMs: number;
};

// 不依赖本地状态、任务顺序或随机数，相同记录在刷新、切回和服务端渲染时使用同一张插画。
function illustrationFor(recordId: string) {
  let hash = 0;
  for (let i = 0; i < recordId.length; i++) {
    hash = (Math.imul(31, hash) + recordId.charCodeAt(i)) >>> 0;
  }
  return WORKBENCH_ILLUSTRATIONS[hash % WORKBENCH_ILLUSTRATIONS.length];
}

function Sky() {
  return (
    <svg className={styles.sky} preserveAspectRatio="none" viewBox="0 0 640 480" fill="none">
      <g data-part="hills">
        <path fill="#9574be" opacity=".17" d="M-48 436Q80 340 228 425T480 402T680 349V500H-48Z" />
        <path fill="#e77949" opacity=".21" d="M-48 357Q75 315 238 411T490 436T680 382V500H-48Z" />
        <path fill="#ffad76" opacity=".44" d="M-48 380Q65 354 222 431T490 454T680 418V500H-48Z" />
        <path stroke="white" opacity=".84" strokeWidth="1.5" d="M-48 370Q65 344 222 421T490 444T680 408" />
        <path stroke="white" opacity=".65" d="M-48 431Q80 335 228 420T480 397T680 344" />
      </g>
      <g fill="#fffdf9">
        <path d="M115 179q0 12 11 12-11 0-11 12 0-12-11-12 11 0 11-12M497 250q0 11 10 11-10 0-10 11 0-11-10-11 10 0 10-11M444 77q0 8 8 8-8 0-8 8 0-8-8-8 8 0 8-8" />
        <circle cx="88" cy="279" r="3" />
        <circle cx="542" cy="159" r="2.8" />
        <circle cx="212" cy="91" r="3" />
      </g>
    </svg>
  );
}

function Star() {
  return (
    <svg className={styles.sun} viewBox="0 0 200 200" fill="none">
      <g data-part="light">
        <circle cx="100" cy="100" r="66" stroke="#fff" strokeWidth=".85" />
        <circle cx="100" cy="100" r="77" stroke="currentColor" strokeWidth="2" strokeOpacity=".64" strokeDasharray="1 5.04" />
      </g>
      <circle cx="100" cy="100" r="46" fill="#fff9ed" />
      <circle cx="100" cy="100" r="46" fill="currentColor" opacity=".16" />
      <path d="M100 68Q101 99 128 100 101 101 100 132 99 101 72 100 99 99 100 68" fill="currentColor" />
      <path d="M160 40Q160 50 169 50 160 50 160 60 160 50 151 50 160 50 160 40" fill="white" />
    </svg>
  );
}

// 动效按钮在出图、取消或关闭动效时会移除，键盘焦点随之回到画廊的状态标题。
function keepStageFocus(button: HTMLButtonElement | null) {
  if (!button) return;
  return () => {
    if (document.activeElement === button) {
      button.closest("section")?.querySelector<HTMLElement>('[role="status"]')?.focus({ preventScroll: true });
    }
  };
}

const noSubscription = () => () => {};
const supportsAnimation = () => typeof Element.prototype.animate === "function";
const serverSnapshot = () => false;

function Scene({ recordId, index, total, active, reducedMotion, phase, delayMs }: WorkbenchGenerationSceneProps) {
  const illustration = illustrationFor(recordId);
  const [unavailable, setUnavailable] = useState(false);
  const scene = useRef<HTMLDivElement>(null);
  const motion = useRef<ReturnType<typeof createGenerationMotion> | null>(null);
  const hasAnimations = useSyncExternalStore(noSubscription, supportsAnimation, serverSnapshot);
  const primary = index === 0 && !unavailable;
  const enabled = primary && hasAnimations && !reducedMotion;
  const waiting = phase === "waiting";

  useLayoutEffect(() => {
    if (!enabled) return;
    return () => {
      motion.current?.dispose();
      motion.current = null;
    };
  }, [enabled]);

  useLayoutEffect(() => {
    if (!enabled || !scene.current) return;
    if (active && waiting) motion.current ??= createGenerationMotion(scene.current, illustration.theme);
    motion.current?.sync(active, waiting);
  }, [active, enabled, illustration.theme, waiting]);

  return (
    <div
      className={styles.scene}
      data-theme={illustration.theme}
      data-index={index}
      data-multi={total > 1}
      data-phase={phase}
      data-active={active}
      data-reduced={reducedMotion}
      style={{ "--phase": `${-index * 2.8}s`, "--delay": `${delayMs}ms` } as CSSProperties}
    >
      <div className={styles.paper} aria-hidden>
        <div className={styles.atmosphere} />
        <Sky />
        {primary ? (
          <div className={styles.art} ref={scene}>
            <div data-part="glow" />
            <div className={styles.departure}>
              <div data-part="response">
                <WorkbenchGenerationArt illustration={illustration} onError={() => setUnavailable(true)} />
              </div>
            </div>
          </div>
        ) : (
          <Star />
        )}
        {total > 1 && <span className={styles.serial}>0{index + 1} / 0{total}</span>}
        {total === 1 && (waiting || phase === "cancelling") && (
          <div className={styles.label}>
            {phase === "cancelling" ? "等待确认" : "正在生成图片"}
            <small>等待时可以继续编辑提示词</small>
          </div>
        )}
      </div>
      {active && enabled && waiting && (
        <button
          ref={keepStageFocus}
          data-generation-interaction=""
          type="button"
          className={styles.touch}
          aria-label={illustration.hint}
          title={illustration.hint}
          onClick={() => motion.current?.activate()}
        />
      )}
    </div>
  );
}

export function WorkbenchGenerationScene(props: WorkbenchGenerationSceneProps) {
  return <Scene key={props.recordId} {...props} />;
}
