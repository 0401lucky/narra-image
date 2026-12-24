import { redirect } from "next/navigation";

import { db } from "@/lib/db";
import { SiteHeader } from "@/components/marketing/site-header";
import { MyWorksBoard } from "@/components/works/my-works-board";
import { VideoWorksSection } from "@/components/works/video-works-section";
import { serializeUser } from "@/lib/prisma-mappers";
import { getCurrentUserRecord } from "@/lib/server/current-user";
import { getUserWorksCounts, listUserWorksPage } from "@/lib/server/works";

export const dynamic = "force-dynamic";

export default async function WorksPage() {
  const user = await getCurrentUserRecord();
  if (!user) {
    redirect("/login");
  }

  const [initialPage, counts, myVideos] = await Promise.all([
    listUserWorksPage({ userId: user.id, limit: 24 }),
    getUserWorksCounts(user.id),
    db.generatedVideo.findMany({
      where: { job: { userId: user.id } },
      select: { id: true, posterUrl: true, showcaseStatus: true, url: true },
      orderBy: { createdAt: "desc" },
      take: 48,
    }),
  ]);
  const currentUser = serializeUser(user);

  return (
    <main className="pb-20">
      <SiteHeader activeHref="/works" currentUser={currentUser} />

      <section className="works-surface mx-auto grid max-w-[96rem] gap-6 px-5 pb-12 pt-8 md:px-8">
        <header className="flex flex-wrap items-end justify-between gap-3 border-b border-[var(--line)] pb-5">
          <h1 className="font-serif text-3xl font-semibold tracking-tight text-[var(--ink)] md:text-4xl">作品</h1>
          <p className="text-sm tabular-nums text-[var(--ink-soft)]">{counts.total} 张图片{myVideos.length ? ` · ${myVideos.length} 个视频` : ""}</p>
        </header>

        <MyWorksBoard
          key={user.id}
          counts={counts}
          initialItems={initialPage.items}
          initialHasMore={initialPage.hasMore}
          initialCursor={initialPage.nextCursor}
        />

        <div className="mt-10">
          <h2 className="mb-4 text-2xl font-semibold text-[var(--ink)]">我的视频</h2>
          <VideoWorksSection initialVideos={myVideos} />
        </div>
      </section>
    </main>
  );
}
