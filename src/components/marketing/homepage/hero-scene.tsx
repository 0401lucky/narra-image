"use client";

import { useId, useLayoutEffect, useRef, type KeyboardEvent } from "react";
import { Check, ChevronLeft, ChevronRight, Copy, ImageOff, Pause, Play, RotateCcw } from "lucide-react";

import { MOTION_DURATION } from "@/lib/motion";

import { HeroSheet } from "./hero-sheet";
import { HERO_SCENES } from "./constants";
import type { HomeSceneId } from "./types";
import type { SceneDirection } from "./hooks/use-hero-scene";
import { useHeroScene } from "./hooks/use-hero-scene";
import { useHomeMotion } from "./hooks/use-home-motion";
import { usePromptClipboard } from "./hooks/use-prompt-clipboard";
import styles from "./homepage.module.css";

export function HeroScene() {
  const { scene, imageState, sheets, settleSheet, turn, requestedId, failedId, requestScene } = useHeroScene();
  const motion = useHomeMotion();
  const clipboard = usePromptClipboard({ text: scene.prompt, identity: `hero:${scene.id}` });
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const instanceId = useId();
  const imageNodes = useRef<Partial<Record<HomeSceneId, HTMLImageElement>>>({});
  const annotationNodes = useRef<Partial<Record<HomeSceneId, HTMLDivElement>>>({});
  const lastTurn = useRef<typeof turn>(null);
  const touch = useRef<{ x: number; y: number; id: number } | null>(null);
  const activeIndex = HERO_SCENES.findIndex((item) => item.id === scene.id);

  // There are at most four active native animations. A rapid reversal starts
  // from the actual on-screen pose, not from the edge of a freshly queued slide.
  const activeAnimations = useRef(new Map<HTMLElement, Animation>());
  useLayoutEffect(() => {
    const running = activeAnimations.current;
    return () => { running.forEach((animation) => animation.cancel()); running.clear(); };
  }, []);
  useLayoutEffect(() => {
    const running = activeAnimations.current;
    const poses = new Map<HTMLElement, Keyframe>();
    for (const [node, animation] of running) {
      if (motion.enabled && animation.playState === "running") {
        const { transform, opacity } = getComputedStyle(node);
        poses.set(node, { transform, opacity, visibility: "visible" });
      }
      animation.cancel();
    }
    running.clear();
    if (lastTurn.current === turn) return;
    lastTurn.current = turn;
    if (!turn || !motion.enabled) return;

    function slide(node: HTMLElement | undefined, incoming: boolean, distance: string) {
      if (!node?.animate || !turn) return;
      const shift = (incoming ? 1 : -1) * turn.direction;
      const offset = `translateX(${shift < 0 ? "-" : ""}${distance})`;
      const rest = { transform: "translateX(0)", opacity: 1, visibility: "visible" };
      const edge = { transform: offset, opacity: incoming ? 0 : 0.12, visibility: "visible" };
      const start = poses.get(node) ?? (incoming ? edge : rest);
      running.set(node, node.animate([start, incoming ? rest : edge], {
        duration: MOTION_DURATION.slow * 1000,
        easing: "cubic-bezier(0.22, 1, 0.36, 1)",
      }));
    }
    slide(imageNodes.current[turn.from], false, "6%");
    slide(imageNodes.current[turn.to], true, "8%");
    slide(annotationNodes.current[turn.from], false, "12px");
    slide(annotationNodes.current[turn.to], true, "16px");
  }, [turn, motion.enabled]);

  function step(direction: SceneDirection) {
    const index = HERO_SCENES.findIndex((item) => item.id === (requestedId ?? scene.id));
    requestScene(HERO_SCENES[(index + direction + HERO_SCENES.length) % HERO_SCENES.length].id, direction);
  }
  const pendingScene = HERO_SCENES.find((item) => item.id === requestedId);
  const failedScene = HERO_SCENES.find((item) => item.id === failedId);

  function handleTabKey(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    let nextIndex: number;
    if (event.key === "ArrowRight") nextIndex = (index + 1) % HERO_SCENES.length;
    else if (event.key === "ArrowLeft") nextIndex = (index + HERO_SCENES.length - 1) % HERO_SCENES.length;
    else if (event.key === "Home") nextIndex = 0;
    else if (event.key === "End") nextIndex = HERO_SCENES.length - 1;
    else return;
    event.preventDefault();
    tabRefs.current[nextIndex]?.focus();
    requestScene(HERO_SCENES[nextIndex].id, event.key === "ArrowLeft" || event.key === "Home" ? -1 : 1);
  }

  return (
    <div className={styles.heroArt} data-scene-mood={scene.id}>
      <div className={styles.heroAura} aria-hidden="true" />
      <div
        className={styles.heroFrame}
        data-home-hero-frame
        data-scene-id={scene.id}
        data-image-state={imageState}
        data-effect-active={motion.enabled}
      >
        <div className={styles.sceneBar}>
          <div role="tablist" aria-label="示意画面风格" className={styles.sceneTabs}>
            {HERO_SCENES.map((item, index) => (
              <button
                key={item.id}
                ref={(element) => { tabRefs.current[index] = element; }}
                id={`${instanceId}-tab-${item.id}`}
                type="button"
                role="tab"
                aria-selected={scene.id === item.id}
                aria-controls={`${instanceId}-scene`}
                tabIndex={scene.id === item.id ? 0 : -1}
                data-pending={requestedId === item.id && imageState === "ready"}
                className={styles.sceneTab}
                onClick={() => requestScene(item.id, index < activeIndex ? -1 : 1)}
                onKeyDown={(event) => handleTabKey(event, index)}
              >
                <span aria-hidden>{String(index + 1).padStart(2, "0")}</span>
                {item.label}
              </button>
            ))}
          </div>
          <div className={styles.sceneStepControls} aria-label="切换样作">
            <button
              type="button"
              className={styles.sceneStepButton}
              aria-label="上一幅样作"
              onClick={() => step(-1)}
            >
              <ChevronLeft aria-hidden />
            </button>
            <button
              type="button"
              className={styles.sceneStepButton}
              aria-label="下一幅样作"
              onClick={() => step(1)}
            >
              <ChevronRight aria-hidden />
            </button>
          </div>
        </div>

        <div
          id={`${instanceId}-scene`}
          role="tabpanel"
          aria-labelledby={`${instanceId}-tab-${scene.id}`}
          aria-busy={requestedId !== null}
          className={styles.sceneStage}
        >
          <div className={styles.sceneMat}>
            <div
              className={styles.sceneViewport}
              data-home-hero-viewport
              onTouchStart={(event) => {
                const point = event.touches[0];
                touch.current = point && event.touches.length === 1 && !(event.target as Element).closest("button")
                  ? { x: point.clientX, y: point.clientY, id: point.identifier } : null;
              }}
              onTouchCancel={() => { touch.current = null; }}
              onTouchEnd={(event) => {
                const start = touch.current;
                touch.current = null;
                const point = event.changedTouches[0];
                if (!start || !point || point.identifier !== start.id || event.touches.length) return;
                const dx = point.clientX - start.x, dy = point.clientY - start.y;
                if (Math.abs(dx) >= 48 && Math.abs(dx) > 1.7 * Math.abs(dy)) step(dx < 0 ? 1 : -1);
              }}
            >
              {HERO_SCENES.map((item) => {
                const sheet = sheets[item.id];
                if (!sheet) return null;
                const active = scene.id === item.id;
                return (
                  <HeroSheet
                    key={`${item.id}:${sheet.attempt}`}
                    scene={item}
                    state={sheet}
                    active={active}
                    onNode={(id, node) => {
                      if (node) imageNodes.current[id] = node;
                      else delete imageNodes.current[id];
                    }}
                    onSettled={settleSheet}
                  />
                );
              })}
              {imageState === "error" ? (
                <div className={styles.sceneFallback}>
                  <ImageOff aria-hidden />
                  <p>示意图暂时无法加载</p>
                  <button type="button" onClick={() => requestScene(scene.id)}><RotateCcw aria-hidden />重试图片</button>
                </div>
              ) : null}
            </div>
          </div>

          <div className={styles.scenePrompt}>
            {HERO_SCENES.map((item) => sheets[item.id] ? (
              <div
                key={item.id}
                ref={(node) => { if (node) annotationNodes.current[item.id] = node; else delete annotationNodes.current[item.id]; }}
                data-home-sheet-caption={item.id}
                data-active={item.id === scene.id}
                aria-hidden={item.id !== scene.id}
                className={styles.sheetCaption}
              >
                <div className={styles.promptToolbar}>
                  <span className={styles.promptBadge}>样作 · {item.lightLabel}</span>
                  <span className={styles.promptPreset}>{item.preset}</span>
                </div>
                <p className={styles.promptText} data-home-scene-prompt={item.id === scene.id || undefined}>{item.prompt}</p>
              </div>
            ) : null)}
            <button
              className={styles.copyPrompt}
              data-copied={clipboard.status === "copied"}
              type="button"
              onClick={() => void clipboard.copy()}
              disabled={clipboard.status === "copying"}
            >
              {clipboard.status === "copied" ? <Check aria-hidden /> : <Copy aria-hidden />}
              {clipboard.status === "copied" ? "已复制完整提示词" : clipboard.status === "copying" ? "正在复制" : "复制提示词"}
            </button>
          </div>
        </div>

        <div className={pendingScene ? styles.srOnly : styles.sceneFeedback} aria-live="polite" role="status">
          {pendingScene ? `正在载入${pendingScene.label}示意图…` : failedScene ? (
            <span>{failedScene.label}示意图加载失败{failedId !== scene.id ? "，已保留当前场景" : "，提示词仍可阅读与复制"}。
              {failedId !== scene.id ? <button type="button" onClick={() => requestScene(failedScene.id)}>重试</button> : null}
            </span>
          ) : clipboard.status === "copied" ? "已复制当前场景的完整提示词。" : null}
        </div>
        {clipboard.status === "manual" ? (
          <div className={styles.manualCopy}>
            <p role="status">无法自动复制，请选择下方完整提示词手动复制。</p>
            <label htmlFor={`${instanceId}-copy`}>完整场景提示词</label>
            <textarea id={`${instanceId}-copy`} readOnly value={scene.prompt} onFocus={(event) => event.currentTarget.select()} rows={4} />
            <button type="button" onClick={clipboard.reset}>收起手动复制</button>
          </div>
        ) : null}
      </div>
      <div className={styles.sceneCaption}>
        <p>内置样作 · 非站内生成记录</p>
        <button
          type="button"
          onClick={motion.togglePaused}
          aria-pressed={motion.paused}
          aria-label={motion.paused ? "恢复装饰动效" : "暂停装饰动效"}
          className={styles.motionToggle}
          data-home-motion-toggle
        >
          {motion.paused ? <Play aria-hidden /> : <Pause aria-hidden />}
          {motion.paused ? "恢复动效" : "暂停动效"}
        </button>
      </div>
    </div>
  );
}
