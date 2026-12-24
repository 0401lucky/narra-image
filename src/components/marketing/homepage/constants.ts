import { MOTION_DURATION, MOTION_EASE } from "@/lib/motion";

import type { HomeScene } from "./types";

export const HERO_SCENES = [
  {
    id: "film",
    label: "胶片光影",
    image: "/marketing/home/bookshop-light-v1.png",
    width: 1448,
    height: 1086,
    alt: "旧书店里，黄昏光束穿过百叶窗，照亮暖金色的浮尘",
    lightLabel: "黄金时刻逆光",
    preset: "Editorial · 胶片光影",
    prompt: "黄昏穿过旧书店百叶窗的丁达尔光束，微尘在暖金空气中漂浮，王家卫电影胶片颗粒感，柔和景深，叙事感构图",
  },
  {
    id: "storybook",
    label: "绘本叙事",
    image: "/marketing/home/lantern-fox-v1.png",
    width: 1448,
    height: 1086,
    alt: "小狐狸提着暖黄灯笼走过迷雾森林，水彩纸纹中点缀着星光",
    lightLabel: "手绘水彩肌理",
    preset: "Warm Fable · 绘本笔触",
    prompt: "提着暖黄煤油灯穿过迷雾森林的小狐狸，宫崎骏式温暖手绘水彩质感，星光点缀夜空，细腻纸张纹理",
  },
  {
    id: "oriental",
    label: "东方美学",
    image: "/marketing/home/jiangnan-rain-v2.png",
    width: 1448,
    height: 1086,
    alt: "江南雨巷的檐角滴着雨，远处暖黄灯笼倒映在青石板上",
    lightLabel: "东方水墨留白",
    preset: "Oriental Ink · 东方韵味",
    prompt: "江南雨巷檐角滴落的雨水，远处暖黄灯笼倒映在青石板水面，宋代美学克制留白，电影级冷暖色调对比",
  },
] as const satisfies readonly HomeScene[];

export const HOME_MOTION = {
  imageDeadlineMs: 12000,
  clipboardFeedbackMs: 2500,
  clipboardDeadlineMs: 5000,
  revealDuration: MOTION_DURATION.reveal,
  revealOffset: 24,
  ease: MOTION_EASE.out,
} as const;

export const HOME_MEDIA = {
  reduced: "(prefers-reduced-motion: reduce)",
  finePointer: "(hover: hover) and (pointer: fine)",
  fullNavigation: "(min-width: 1024px)",
} as const;

export const GITHUB_URL = "https://github.com/0401lucky/narra-image";

export const FOOTER_CREATION_LINKS = [
  { href: "/create", label: "创作台" },
  { href: "/prompts", label: "提示词库" },
  { href: "/video", label: "视频创作" },
] as const;

export const FOOTER_EXPLORE_LINKS = [
  { href: "#capabilities", label: "创作工具" },
  { href: "#gallery", label: "社区精选" },
  { href: GITHUB_URL, label: "GitHub 开源项目" },
] as const;
