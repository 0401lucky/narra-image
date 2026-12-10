import { Skeleton } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <main
      className="route-loading-fade min-h-screen bg-[var(--surface)] pb-20 text-[var(--ink)]"
      aria-busy="true"
      aria-live="polite"
      aria-label="页面加载中"
    >
      {/* 顶栏骨架 */}
      <div className="sticky top-0 z-30 border-b border-[var(--line)] bg-[#f5efe6]/92 backdrop-blur-xl">
        <div className="mx-auto flex w-full max-w-[104rem] items-center justify-between gap-4 px-4 py-3 sm:px-6 md:px-10 md:py-4">
          <div className="flex items-center gap-2.5">
            <Skeleton className="h-7 w-20 rounded-lg" />
            <Skeleton className="h-7 w-16 rounded-lg" delay={40} />
          </div>
          <Skeleton className="hidden h-10 w-[26rem] rounded-full lg:block" delay={60} />
          <div className="flex items-center gap-2.5">
            <Skeleton className="h-9 w-28 rounded-full" delay={80} />
            <Skeleton className="size-10 rounded-full" delay={100} />
          </div>
        </div>
      </div>

      {/* 内容骨架 */}
      <section className="mx-auto grid max-w-7xl gap-6 px-5 pt-8 md:px-8">
        <div className="space-y-3">
          <Skeleton className="h-9 w-52 rounded-xl" />
          <Skeleton className="h-4 w-96 max-w-full rounded-md" delay={60} />
        </div>

        <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-3">
          {[0, 1, 2].map((index) => (
            <div key={index} className="studio-card rounded-[1.8rem] p-6">
              <Skeleton className="h-5 w-28 rounded-md" delay={index * 60} />
              <Skeleton className="mt-4 h-28 w-full rounded-2xl" delay={index * 60 + 40} />
              <Skeleton className="mt-4 h-4 w-2/3 rounded-md" delay={index * 60 + 80} />
            </div>
          ))}
        </div>
      </section>
    </main>
  );
}
