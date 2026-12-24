import Link from "next/link";
import { ArrowUpRight, BookOpen, Clapperboard, Image } from "lucide-react";

import styles from "./homepage.module.css";

const tools = [
  { href: "/create", label: "图像创作", description: "从文字与参考图开始。", icon: Image },
  { href: "/prompts", label: "提示词库", description: "找到灵感，继续创作。", icon: BookOpen },
  { href: "/video", label: "视频创作", description: "让画面动起来。", icon: Clapperboard },
] as const;

export function CapabilitySection() {
  return (
    <section id="capabilities" className={styles.capabilities} aria-labelledby="home-capabilities-title">
      <div className={styles.container}>
        <div className={styles.toolsLayout}>
          <h2 id="home-capabilities-title" className={styles.sectionTitle}>创作工具</h2>
          <nav className={styles.toolList} aria-labelledby="home-capabilities-title">
            {tools.map(({ href, label, description, icon: Icon }) => (
              <Link key={href} href={href} prefetch={false} className={styles.toolLink}>
                <Icon className={styles.toolIcon} aria-hidden />
                <span><strong>{label}</strong><span>{description}</span></span>
                <ArrowUpRight className={styles.toolArrow} aria-hidden />
              </Link>
            ))}
          </nav>
        </div>
      </div>
    </section>
  );
}
