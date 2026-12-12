import { GenerationStatus } from "@prisma/client";
import { Activity } from "lucide-react";

import { requireAdminPage } from "@/app/admin/require-admin-page";
import { AdminPagination } from "@/components/admin/admin-pagination";
import { CleanupFailedButton } from "@/components/admin/cleanup-failed-button";
import { GenerationSearchBar } from "@/components/admin/generation-search-bar";
import {
  buildGenerationsExtraParams,
  parseGenerationsSearchParams,
  type GenerationChannelOption,
} from "@/components/admin/generations/filter-url";
import { GenerationsBoard } from "@/components/admin/generations/generations-board";
import { GenerationsSummaryStrip } from "@/components/admin/generations/generations-summary-strip";
import {
  ACTIVE_STATUS_WHERE,
  ADMIN_LOG_FIELDS,
  buildGenerationsOrderBy,
  buildGenerationsWhere,
  combineGenerationWhere,
  COORDINATION_STATUS_WHERE,
} from "@/components/admin/generations/log-query";
import { AdminPageHeader } from "@/components/admin/ui/admin-page-header";
import { hasAdminPermission } from "@/lib/admin-permissions";
import { db } from "@/lib/db";
import { failStalePendingGenerationJobs } from "@/lib/generation/job-refund";
import { imageAvailabilityInclude } from "@/lib/storage/image-availability";
import { presentGenerationImage } from "@/lib/storage/image-presentation";
import { projectGenerationSourceUrls } from "@/lib/storage/image-source-presentation";

export const dynamic = "force-dynamic";

type ChannelMetaRow = GenerationChannelOption & {
  defaultModel: string;
  models: string[];
};

export default async function AdminGenerationsPage(props?: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const admin = await requireAdminPage("/admin/generations");

  const params = (await props?.searchParams) ?? {};
  const filters = parseGenerationsSearchParams(params);

  await failStalePendingGenerationJobs();

  const { hasExtraFilters, searchWhere, visibleWhere } =
    buildGenerationsWhere(filters);
  const orderBy = buildGenerationsOrderBy(filters.sort);

  const coordinationWhere = combineGenerationWhere(
    searchWhere,
    COORDINATION_STATUS_WHERE,
  );
  const pendingWhere = combineGenerationWhere(searchWhere, ACTIVE_STATUS_WHERE);
  const succeededMatchWhere = combineGenerationWhere(visibleWhere, {
    status: GenerationStatus.SUCCEEDED,
  });
  const failedMatchWhere = combineGenerationWhere(visibleWhere, {
    status: GenerationStatus.FAILED,
  });

  const canAggregate = typeof db.generationJob?.aggregate === "function";
  const canQueryChannels = typeof db.providerChannel?.findMany === "function";

  const [
    storedJobs,
    totalCount,
    failedCount,
    pendingCount,
    coordinationCount,
    succeededCount,
    failedMatchCount,
    creditsAggregate,
    channelRows,
  ] = await Promise.all([
    db.generationJob.findMany({
      select: {
        ...ADMIN_LOG_FIELDS,
        apiKey: {
          select: {
            id: true,
            keyPrefix: true,
            name: true,
          },
        },
        images: {
          include: imageAvailabilityInclude,
          orderBy: { createdAt: "asc" },
        },
        user: {
          select: {
            email: true,
            nickname: true,
          },
        },
        videos: {
          orderBy: { createdAt: "asc" },
        },
      },
      orderBy,
      skip: (filters.page - 1) * filters.pageSize,
      take: filters.pageSize,
      where: visibleWhere,
    }),
    db.generationJob.count({ where: visibleWhere }),
    db.generationJob.count({
      where: {
        attempts: { none: {} },
        contractVersion: { lt: 1 },
        status: GenerationStatus.FAILED,
      },
    }),
    db.generationJob.count({ where: pendingWhere }),
    db.generationJob.count({ where: coordinationWhere }),
    db.generationJob.count({ where: succeededMatchWhere }),
    db.generationJob.count({ where: failedMatchWhere }),
    canAggregate
      ? db.generationJob.aggregate({
          _sum: { creditsSpent: true },
          where: visibleWhere,
        })
      : Promise.resolve({ _sum: { creditsSpent: 0 } }),
    canQueryChannels
      ? db.providerChannel.findMany({
          orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
          select: {
            defaultModel: true,
            id: true,
            isActive: true,
            models: true,
            name: true,
            slug: true,
          },
        })
      : Promise.resolve([] as ChannelMetaRow[]),
  ]);

  const channelMap = new Map(channelRows.map((ch) => [ch.id, ch]));

  const channelOptions: GenerationChannelOption[] = channelRows.map((ch) => ({
    id: ch.id,
    isActive: ch.isActive,
    name: ch.name,
    slug: ch.slug,
  }));

  const modelSuggestionSet = new Set<string>();
  for (const ch of channelRows) {
    if (ch.defaultModel) modelSuggestionSet.add(ch.defaultModel);
    for (const m of ch.models) {
      if (m) modelSuggestionSet.add(m);
    }
  }
  for (const job of storedJobs) {
    if (job.model) modelSuggestionSet.add(job.model);
  }
  const modelSuggestions = Array.from(modelSuggestionSet).sort();

  const projectedJobs = await projectGenerationSourceUrls(
    storedJobs.map((job) => ({
      ...job,
      images: job.images.map(({ mediaAsset, ...image }) => ({
        ...image,
        ...presentGenerationImage({ ...image, mediaAsset }),
      })),
    })),
  );

  const jobs = projectedJobs.map((job) => {
    const channel = job.providerChannelId
      ? channelMap.get(job.providerChannelId)
      : undefined;
    return {
      ...job,
      channelName: channel?.name ?? null,
      channelSlug: channel?.slug ?? null,
    };
  });

  // 计算本页已完结记录的平均耗时
  const durations = jobs
    .filter((job) => job.completedAt !== null)
    .map((job) =>
      Math.max(
        0,
        new Date(job.completedAt!).getTime() -
          new Date(job.startedAt ?? job.createdAt).getTime(),
      ),
    );
  const avgDurationMs =
    durations.length > 0
      ? durations.reduce((sum, ms) => sum + ms, 0) / durations.length
      : null;

  const totalPages = Math.ceil(totalCount / filters.pageSize);
  const extraParams = buildGenerationsExtraParams(filters);
  const totalCreditsSpent = creditsAggregate._sum?.creditsSpent ?? 0;

  return (
    <main className="pb-16">
      <section className="mx-auto grid max-w-[96rem] gap-5 px-4 pt-6 md:px-7">
        <AdminPageHeader
          eyebrow="USAGE LOGS & DIAGNOSTICS"
          icon={Activity}
          title="生成使用日志"
          description="按调用时间轴全量追踪图文与视频生成记录、渠道路由、令牌消耗与延迟耗时；点击行内实体标签可快速下钻筛选，点击「排障」查看只读重试轨迹。"
        />

        <GenerationsSummaryStrip
          filters={filters}
          metrics={{
            avgDurationMs,
            coordinationCount,
            failedMatchCount,
            pendingCount,
            succeededCount,
            totalCount,
            totalCreditsSpent,
          }}
        />

        <GenerationSearchBar
          channelId={filters.channelId}
          channels={channelOptions}
          coordinationCount={coordinationCount}
          from={filters.from}
          initialValue={filters.q}
          mode={filters.mode}
          model={filters.model}
          modelSuggestions={modelSuggestions}
          pageSize={filters.pageSize}
          pendingCount={pendingCount}
          range={filters.range}
          sort={filters.sort}
          source={filters.source}
          status={filters.status}
          to={filters.to}
          token={filters.token}
          type={filters.type}
          user={filters.user}
        />

        {jobs.length > 0 ? (
          <GenerationsBoard
            canAdjustCredits={hasAdminPermission(admin, "users.credits")}
            failedCount={failedCount}
            filters={filters}
            jobs={jobs}
          />
        ) : (
          <div className="studio-card grid gap-4 rounded-2xl border border-dashed border-[var(--line)] p-10 text-center">
            <p className="text-sm text-[var(--ink-soft)]">
              {filters.q || hasExtraFilters
                ? "没有符合当前多维检索与筛选条件的使用日志。"
                : "暂无生成使用日志。"}
            </p>
            {failedCount > 0 ? (
              <div className="flex justify-center">
                <CleanupFailedButton compact failedCount={failedCount} />
              </div>
            ) : null}
          </div>
        )}

        <AdminPagination
          currentPage={filters.page}
          totalPages={totalPages}
          basePath="/admin/generations"
          extraParams={extraParams}
        />
      </section>
    </main>
  );
}
