import { Skeleton } from "@/components/ui/skeleton";

export default function WorksLoading() {
  return (
    <main
      className="route-loading-fade min-h-screen pb-20"
      aria-busy="true"
      aria-live="polite"
      aria-label="作品页加载中"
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

      <section className="works-surface mx-auto grid max-w-[96rem] gap-6 px-5 pt-8 md:px-8">
        <div className="flex flex-col gap-5 xl:flex-row xl:items-end xl:justify-between">
          <div className="space-y-3">
            <div className="flex items-center gap-3">
              <Skeleton className="size-12 rounded-full" />
              <div className="space-y-2">
                <Skeleton className="h-3 w-14 rounded" />
                <Skeleton className="h-8 w-28 rounded-lg" delay={40} />
              </div>
            </div>
            <Skeleton className="h-4 w-96 max-w-full rounded-md" delay={70} />
          </div>
          <div className="grid grid-cols-3 gap-3">
            {[0, 1, 2].map((idx) => (
              <div key={idx} className="studio-card min-w-24 px-4 py-3">
                <Skeleton className="mx-auto h-3 w-12 rounded" delay={idx * 40} />
                <Skeleton className="mx-auto mt-2 h-7 w-10 rounded-md" delay={idx * 40 + 30} />
              </div>
            ))}
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {[0, 1, 2, 3, 4, 5, 6, 7].map((idx) => (
            <div key={idx} className="studio-card overflow-hidden p-3">
              <Skeleton className="aspect-[4/5] w-full rounded-xl" delay={idx * 35} />
              <Skeleton className="mt-3 h-4 w-3/4 rounded-md" delay={idx * 35 + 30} />
              <Skeleton className="mt-2 h-3 w-1/2 rounded-md" delay={idx * 35 + 50} />
            </div>
          ))}
        </div>
      </section>
    </main>
  );
}
