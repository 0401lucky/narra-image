"use client";

import Link from "next/link";
import { ArrowUpRight, BookOpen, Clapperboard, Image as ImageIcon } from "lucide-react";

import { HomeReveal } from "./home-reveal";
import { useHomeVisibility } from "./hooks/use-home-visibility";
import { usePointerDepth } from "./hooks/use-pointer-depth";
import styles from "./homepage.module.css";

const TOOLS = [
  {
    index: "01",
    id: "create",
    href: "/create",
    label: "图像创作",
    en: "Image Atelier",
    tag: "文生图 · 参考图延伸 · A/B 校样",
    description: "用自然语言与参考图构建画面，在同一创作台里持续迭代构图、光影与细节，支持同批多图校样对比。",
    cta: "进入创作台",
    icon: ImageIcon,
  },
  {
    index: "02",
    id: "prompts",
    href: "/prompts",
    label: "提示词库",
    en: "Prompt Archive",
    tag: "精选范例 · 一键复用",
    description: "浏览经过打磨的光影、材质与叙事构图提示词，一键带入创作台继续延展你的视觉灵感。",
    cta: "探索灵感词",
    icon: BookOpen,
  },
  {
    index: "03",
    id: "video",
    href: "/video",
    label: "视频创作",
    en: "Motion Studio",
    tag: "镜头延展 · 动态叙事",
    description: "让静止的画面获得时间维度，延续原有光影与美术风格，生成更具电影感的动态片段。",
    cta: "前往视频创作",
    icon: Clapperboard,
  },
] as const;

type ToolItem = (typeof TOOLS)[number];

function ToolMotif({ id }: { id: ToolItem["id"] }) {
  if (id === "create") {
    return (
      <div className={styles.toolMotif} aria-hidden="true">
        <span className={styles.motifCanvasBack} />
        <span className={styles.motifCanvasFront}>
          <span className={styles.motifSun} />
          <span className={styles.motifHorizon} />
        </span>
      </div>
    );
  }
  if (id === "prompts") {
    return (
      <div className={styles.toolMotif} aria-hidden="true">
        <span className={styles.motifSheetBack} />
        <span className={styles.motifSheetFront}>
          <span className={styles.motifLineShort} />
          <span className={styles.motifLineLong} />
          <span className={styles.motifLineMid} />
        </span>
      </div>
    );
  }
  return (
    <div className={styles.toolMotif} aria-hidden="true">
      <span className={styles.motifFilm}>
        <span className={styles.motifSprockets} />
        <span className={styles.motifPlayTriangle} />
        <span className={styles.motifSprockets} />
      </span>
    </div>
  );
}

function ToolCard({ tool, visible }: { tool: ToolItem; visible: boolean }) {
  const ref = usePointerDepth<HTMLAnchorElement>({ enabled: visible, maxTilt: 0 });
  const Icon = tool.icon;

  return (
    <Link ref={ref} href={tool.href} prefetch={false} className={styles.toolCard}>
      <div className={styles.toolCardTop}>
        <span className={styles.toolIndex} aria-hidden="true">{tool.index}</span>
        <span className={styles.toolIconWrap}>
          <Icon className={styles.toolIcon} aria-hidden />
        </span>
      </div>

      <ToolMotif id={tool.id} />

      <div className={styles.toolCardBody}>
        <span className={styles.toolTag}>{tool.tag}</span>
        <div className={styles.toolHeading}>
          <strong>{tool.label}</strong>
          <span aria-hidden="true">{tool.en}</span>
        </div>
        <p className={styles.toolDescription}>{tool.description}</p>
      </div>

      <div className={styles.toolCardFoot}>
        <span>{tool.cta}</span>
        <ArrowUpRight className={styles.toolArrow} aria-hidden />
      </div>
    </Link>
  );
}

export function CapabilitySection() {
  const { ref, visible } = useHomeVisibility<HTMLDivElement>();

  return (
    <section id="capabilities" className={styles.capabilities} aria-labelledby="home-capabilities-title">
      <HomeReveal className={styles.container}>
        <div ref={ref} className={styles.toolsPanel}>
          <div className={styles.toolsHeader}>
            <div>
              <p className={styles.eyebrow}>
                <span className={styles.eyebrowIndex}>02</span>
                <span className={styles.eyebrowRule} aria-hidden />
                <span>CREATIVE SUITE · 影像创作矩阵</span>
              </p>
              <div className={styles.galleryTitle}>
                <h2 id="home-capabilities-title" className={styles.sectionTitle}>创作工具</h2>
                <span aria-hidden="true">Creative Suite</span>
              </div>
            </div>
            <p className={styles.sectionDescription}>
              从静态画面到动态叙事，围绕真实创作流程打磨的三个核心工作空间。
            </p>
          </div>
          <nav className={styles.toolGrid} aria-labelledby="home-capabilities-title">
            {TOOLS.map((tool) => (
              <ToolCard key={tool.href} tool={tool} visible={visible} />
            ))}
          </nav>
        </div>
      </HomeReveal>
    </section>
  );
}
