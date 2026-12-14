import Link from "next/link";
import { ArrowLeft } from "lucide-react";

import { FeaturedGallery } from "@/components/marketing/featured-gallery";
import { GALLERY_PAGE_SIZE } from "@/components/marketing/homepage/gallery-constants";
import { HomeMotionProvider } from "@/components/marketing/homepage/home-motion-provider";
import { SiteHeader } from "@/components/marketing/site-header";
import { getFeaturedGallery } from "@/lib/server/featured-gallery";
import styles from "@/components/marketing/homepage/homepage.module.css";
import "@/components/marketing/homepage/fonts.css";

export const dynamic = "force-dynamic";
export const metadata = { title: "社区精选 · Narra Image" };

type FeaturedPageProps = {
  searchParams: Promise<{ cursor?: string | string[] }>;
};

export default async function FeaturedPage({ searchParams }: FeaturedPageProps) {
  const { cursor: requested } = await searchParams;
  const { currentUser, cursor, page, failed, invalid } = await getFeaturedGallery(GALLERY_PAGE_SIZE, requested);

  return (
    <HomeMotionProvider>
      <SiteHeader currentUser={currentUser} variant="home" />
      <main id="gallery" className={styles.gallery}>
        <div className={styles.container}>
          <div className={styles.galleryHeader}>
            <div>
              <p className={styles.eyebrow}>CURATED WORKS · 佳作展映</p>
              <div className={styles.galleryTitle}>
                <h1 className={styles.sectionTitle}>全部精选</h1><span>Exhibitions</span>
              </div>
              <p className={styles.sectionDescription}>按入选时间从新到旧排列。点击作品查看详情，或直接放大欣赏。</p>
            </div>
            <Link href="/#gallery" prefetch={false} className={styles.secondaryButton}>
              <ArrowLeft className={styles.actionIcon} aria-hidden />返回首页精选
            </Link>
          </div>
          {invalid ? (
            <div role="alert">
              <p className={styles.sectionDescription}>这个精选分页链接无效。</p>
              <Link href="/featured" prefetch={false} className={styles.primaryButton}>返回第一页</Link>
            </div>
          ) : (
            <FeaturedGallery
              key={JSON.stringify([currentUser?.id ?? null, cursor])}
              currentCursor={cursor}
              works={page.items}
              initialHasMore={page.hasMore}
              initialNextCursor={page.nextCursor}
              initialError={failed}
              isAuthenticated={Boolean(currentUser)}
            />
          )}
        </div>
      </main>
    </HomeMotionProvider>
  );
}
