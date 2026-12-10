import { Skeleton } from "@/components/ui/skeleton";

export default function ApiKeysLoading() {
  return (
    <main
      className="route-loading-fade min-h-screen pb-20"
      aria-busy="true"
      aria-live="polite"
      aria-label="API 控制台加载中"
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
        <div className="space-y-2.5">
          <Skeleton className="h-9 w-44 rounded-xl" />
          <Skeleton className="h-4 w-[32rem] max-w-full rounded-md" delay={50} />
        </div>
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_380px]">
          <div className="studio-card space-y-4 rounded-[1.8rem] p-6">
            <Skeleton className="h-6 w-36 rounded-md" />
            <Skeleton className="h-12 w-full rounded-xl" delay={40} />
            <Skeleton className="h-20 w-full rounded-2xl" delay={80} />
            <Skeleton className="h-20 w-full rounded-2xl" delay={110} />
          </div>
          <div className="studio-card space-y-4 rounded-[1.8rem] p-6">
            <Skeleton className="h-6 w-28 rounded-md" delay={50} />
            <Skeleton className="h-40 w-full rounded-2xl" delay={90} />
          </div>
        </div>
      </section>
    </main>
  );
}
