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
        <HomeReveal as="section" id="gallery" className={styles.gallery}>
          <div className={styles.container}>
            <div className={styles.galleryHeader}>
              <div>
                <p className={styles.eyebrow}>
                  <span className={styles.eyebrowIndex}>01</span>
                  <span className={styles.eyebrowRule} aria-hidden />
                  <span>CURATED EXHIBITION · 社区作品展映</span>
                </p>
                <div className={styles.galleryTitle}>
                  <h2 className={styles.sectionTitle}>社区精选</h2>
                  <span aria-hidden="true">Selected Works</span>
                </div>
                <p className={styles.sectionDescription}>
                  来自创作者们的真实影像作品，点击作品可查看原图细节，展开灵感词可复制或直接做同款。
                </p>
              </div>
              <p className={styles.galleryMeta}>点击卡片查看详情 · 展开灵感词复用提示词</p>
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
        <CapabilitySection />
      </main>
      <HomeFooter isAuthenticated={Boolean(currentUser)} />
    </HomeMotionProvider>
  );
}
