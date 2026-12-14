import Link from "next/link";

import { getFeaturedGallery } from "@/lib/server/featured-gallery";
import { SiteHeader } from "@/components/marketing/site-header";
import { FeaturedGallery } from "@/components/marketing/featured-gallery";
import { CapabilitySection } from "@/components/marketing/homepage/capability-section";
import { HomeFooter } from "@/components/marketing/homepage/home-footer";
import { HomeHero } from "@/components/marketing/homepage/home-hero";
import { HomeMotionProvider } from "@/components/marketing/homepage/home-motion-provider";
import { HomeReveal } from "@/components/marketing/homepage/home-reveal";
import { HOME_GALLERY_LIMIT } from "@/components/marketing/homepage/gallery-constants";
import styles from "@/components/marketing/homepage/homepage.module.css";
import "@/components/marketing/homepage/fonts.css";

// 首页依赖登录态与精选作品运行时数据，不在构建阶段预渲染。
export const dynamic = "force-dynamic";

export default async function Home() {
  const { currentUser, page: featuredPage, failed } = await getFeaturedGallery(HOME_GALLERY_LIMIT);

  return (
    <HomeMotionProvider>
      <SiteHeader currentUser={currentUser} variant="home" activeHref="/" />
      <main>
        <HomeHero />
        <CapabilitySection />
        <HomeReveal as="section" id="gallery" className={styles.gallery}>
          <div className={styles.container}>
            <div className={styles.galleryHeader}>
              <div>
                <p className={styles.eyebrow}><span>02</span><i aria-hidden /><span>CURATED WORKS · 佳作展映</span></p>
                <div className={styles.galleryTitle}><h2 className={styles.sectionTitle}>社区精选</h2><span>Exhibitions</span></div>
                <p className={styles.sectionDescription}>浏览创作者用 Narra Image 编织的光影故事，展开作品卡片，阅读与复用获准公开的灵感。</p>
              </div>
              <Link href="/create" prefetch={false} className={styles.primaryButton}>开启灵感创作</Link>
            </div>
            <FeaturedGallery
              key={currentUser?.id ?? "guest"}
              variant="preview"
              works={featuredPage.items}
              initialHasMore={featuredPage.hasMore}
              initialNextCursor={featuredPage.nextCursor}
              initialError={failed}
              isAuthenticated={Boolean(currentUser)}
            />
          </div>
        </HomeReveal>
      </main>
      <HomeFooter isAuthenticated={Boolean(currentUser)} />
    </HomeMotionProvider>
  );
}
