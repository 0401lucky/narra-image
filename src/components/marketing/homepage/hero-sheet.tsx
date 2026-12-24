"use client";

/* eslint-disable @next/next/no-img-element */

import { useEffect, useRef } from "react";

import { HOME_MOTION } from "./constants";
import type { HeroSheetState } from "./hooks/use-hero-scene";
import type { HomeScene, HomeSceneId } from "./types";
import styles from "./homepage.module.css";

type Props = {
  scene: HomeScene;
  state: HeroSheetState;
  active: boolean;
  onNode: (id: HomeSceneId, image: HTMLImageElement | null) => void;
  onSettled: (id: HomeSceneId, attempt: number, ok: boolean) => void;
};

export function HeroSheet({ scene, state, active, onNode, onSettled }: Props) {
  const ref = useRef<HTMLImageElement>(null);
  const { id } = scene;
  const { attempt, status } = state;
  useEffect(() => {
    const image = ref.current;
    if (!image || status !== "loading") return;
    let settled = false;
    let decoding = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      onSettled(id, attempt, ok);
    };
    const decode = () => {
      if (settled || decoding) return;
      decoding = true;
      if (typeof image.decode !== "function") return finish(image.naturalWidth > 0);
      image.decode().then(() => finish(image.naturalWidth > 0), () => finish(false));
    };
    const fail = () => finish(false);
    image.addEventListener("load", decode);
    image.addEventListener("error", fail);
    const timer = setTimeout(fail, HOME_MOTION.imageDeadlineMs);
    if (image.complete) {
      if (image.naturalWidth > 0) decode();
      else fail();
    }
    return () => {
      settled = true;
      clearTimeout(timer);
      image.removeEventListener("load", decode);
      image.removeEventListener("error", fail);
    };
  }, [id, attempt, status, onSettled]);

  return (
    <img
      ref={(node) => {
        ref.current = node;
        onNode(id, node);
      }}
      data-home-sheet={id}
      data-home-scene-image={active || undefined}
      data-active={active && status !== "error"}
      aria-hidden={!active}
      alt={active ? scene.alt : ""}
      src={scene.image}
      width={scene.width}
      height={scene.height}
      loading="eager"
      fetchPriority={id === "film" ? "high" : "auto"}
      decoding="async"
      draggable={false}
      className={styles.sceneImage}
    />
  );
}
