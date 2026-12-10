import { Skeleton } from "@/components/ui/skeleton";

export default function PromptsLoading() {
  return (
    <main
      className="route-loading-fade min-h-screen bg-[#f5efe6] pb-20"
      aria-busy="true"
      aria-live="polite"
      aria-label="提示词库加载中"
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

      <section className="mx-auto grid max-w-7xl gap-6 px-4 py-8 sm:px-6 lg:px-8">
        <div className="studio-card rounded-[2rem] p-6 md:p-8">
          <Skeleton className="mx-auto h-8 w-56 rounded-xl" />
          <Skeleton className="mx-auto mt-3 h-4 w-96 max-w-full rounded-md" delay={40} />
          <Skeleton className="mx-auto mt-6 h-12 w-full max-w-2xl rounded-2xl" delay={70} />
        </div>

        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {[0, 1, 2, 3, 4, 5].map((idx) => (
            <div key={idx} className="studio-card overflow-hidden rounded-[1.6rem] p-4">
              <Skeleton className="aspect-[16/10] w-full rounded-xl" delay={idx * 40} />
              <Skeleton className="mt-4 h-5 w-2/3 rounded-md" delay={idx * 40 + 30} />
              <Skeleton className="mt-2 h-4 w-full rounded-md" delay={idx * 40 + 50} />
            </div>
          ))}
        </div>
      </section>
    </main>
  );
}
