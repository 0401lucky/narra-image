import { Skeleton } from "@/components/ui/skeleton";

export default function SettingsLoading() {
  return (
    <main
      className="route-loading-fade min-h-screen pb-20"
      aria-busy="true"
      aria-live="polite"
      aria-label="个人中心加载中"
    >
      <div className="sticky top-0 z-30 border-b border-[var(--line)] bg-[#f5efe6]/92 backdrop-blur-xl">
        <div className="mx-auto flex w-full max-w-[104rem] items-center justify-between gap-4 px-4 py-3 sm:px-6 md:px-10 md:py-4">
          <Skeleton className="h-7 w-36 rounded-lg" />
          <Skeleton className="hidden h-10 w-[26rem] rounded-full lg:block" delay={40} />
          <div className="flex items-center gap-2.5">
            <Skeleton className="h-9 w-28 rounded-full" delay={60} />
            <Skeleton className="size-10 rounded-full" delay={80} />
          </div>
        </div>
      </div>

      <section className="mx-auto grid max-w-7xl gap-6 px-5 pt-8 md:px-8">
        {/* 顶部个人身份横幅骨架 */}
        <div className="studio-card rounded-[2rem] p-6 md:p-8">
          <div className="flex flex-col gap-6 md:flex-row md:items-center md:justify-between">
            <div className="flex items-center gap-5">
              <Skeleton className="size-20 shrink-0 rounded-full md:size-24" />
              <div className="space-y-2.5">
                <Skeleton className="h-7 w-40 rounded-lg" delay={40} />
                <Skeleton className="h-4 w-56 rounded-md" delay={70} />
                <div className="flex gap-2">
                  <Skeleton className="h-6 w-20 rounded-full" delay={90} />
                  <Skeleton className="h-6 w-28 rounded-full" delay={110} />
                </div>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <Skeleton className="h-11 w-32 rounded-full" delay={120} />
              <Skeleton className="h-11 w-28 rounded-full" delay={140} />
            </div>
          </div>

          <div className="mt-6 grid grid-cols-2 gap-3 border-t border-[var(--line)] pt-6 sm:grid-cols-4">
            {[0, 1, 2, 3].map((idx) => (
              <div key={idx} className="rounded-2xl border border-[var(--line)] bg-white/55 p-4">
                <Skeleton className="h-3.5 w-16 rounded" delay={idx * 45} />
                <Skeleton className="mt-2.5 h-7 w-14 rounded-md" delay={idx * 45 + 30} />
              </div>
            ))}
          </div>
        </div>

        {/* 左右分栏骨架 */}
        <div className="grid gap-6 lg:grid-cols-[248px_minmax(0,1fr)]">
          <div className="studio-card space-y-2 rounded-[1.8rem] p-3">
            {[0, 1, 2, 3].map((idx) => (
              <Skeleton key={idx} className="h-12 w-full rounded-2xl" delay={idx * 40} />
            ))}
          </div>
          <div className="studio-card space-y-5 rounded-[1.8rem] p-6 md:p-7">
            <Skeleton className="h-7 w-36 rounded-lg" />
            <Skeleton className="h-4 w-80 max-w-full rounded-md" delay={40} />
            <div className="grid gap-4 pt-2 sm:grid-cols-2">
              <Skeleton className="h-12 w-full rounded-xl" delay={70} />
              <Skeleton className="h-12 w-full rounded-xl" delay={100} />
            </div>
            <Skeleton className="h-32 w-full rounded-2xl" delay={130} />
          </div>
        </div>
      </section>
    </main>
  );
}
