import Link from "next/link";
import { ArrowRight, ArrowDown } from "lucide-react";

import { HeroScene } from "./hero-scene";
import styles from "./homepage.module.css";

export function HomeHero() {
  return (
    <section id="hero" className={styles.hero} data-home-hero aria-labelledby="home-title">
      <div className={styles.container}>
        <div className={styles.heroGrid}>
          <div className={styles.heroText}>
            <h1 id="home-title" className={styles.headline}>从灵感<span>到画面</span></h1>
            <p className={styles.heroDescription}>生成图像，用文字与参考图延伸你的作品。</p>
            <div className={styles.heroActions}>
              <Link href="/create" prefetch={false} className={styles.primaryButton}>
                开始创作 <ArrowRight aria-hidden className={styles.actionIcon} />
              </Link>
              <a href="#gallery" className={styles.textButton}>
                浏览精选 <ArrowDown aria-hidden className={styles.actionIcon} />
              </a>
            </div>
          </div>
          <HeroScene />
        </div>
      </div>
    </section>
  );
}
