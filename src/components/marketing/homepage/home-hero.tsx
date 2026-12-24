import Link from "next/link";
import { ArrowDown, ArrowRight } from "lucide-react";

import { HeroScene } from "./hero-scene";
import styles from "./homepage.module.css";

const HERO_PILLARS = [
  "文生图与参考图延伸",
  "同批多图校样对比",
  "灵感提示词一键复用",
] as const;

export function HomeHero() {
  return (
    <section id="hero" className={styles.hero} data-home-hero aria-labelledby="home-title">
      <div className={styles.container}>
        <div className={styles.heroGrid}>
          <div className={styles.heroText}>
            <p className={styles.heroEyebrow}>
              <span className={styles.heroEyebrowDot} aria-hidden />
              <span>NARRA STUDIO</span>
              <span className={styles.heroEyebrowDivider} aria-hidden />
              <span>叙事影像画室</span>
            </p>
            <h1 id="home-title" className={styles.headline}>
              从灵感<span>到画面</span>
            </h1>
            <p className={styles.heroSubhead} aria-hidden="true">
              Where light, words, and frames compose a story.
            </p>
            <p className={styles.heroDescription}>
              以文字与参考图展开创作，在暖纸画室里推敲构图、光影与细节，让每一帧想象都能被清晰定格与延续。
            </p>
            <div className={styles.heroActions}>
              <Link href="/create" prefetch={false} className={styles.primaryButton}>
                <span>开始创作</span>
                <ArrowRight aria-hidden className={styles.actionIcon} />
              </Link>
              <a href="#gallery" className={styles.secondaryButton}>
                <span>浏览精选</span>
                <ArrowDown aria-hidden className={styles.actionIcon} />
              </a>
            </div>
            <ul className={styles.heroPillars} aria-label="核心创作体验">
              {HERO_PILLARS.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </div>
          <HeroScene />
        </div>
      </div>
    </section>
  );
}
