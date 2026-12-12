import "server-only";

import { GenerationStatus, ShowcaseStatus } from "@prisma/client";

import type { AdminShellSummary } from "@/components/admin/admin-frame";
import {
  AdminAccessError,
  type AdminAccess,
  type AdminPermission,
  hasAdminPermission,
} from "@/lib/admin-permissions";
import { db } from "@/lib/db";
import { getStorageManagementOverview } from "@/lib/storage/image-management";
import {
  formatAppDateKey,
  formatAppShortDayLabel,
  getAppDayStart,
} from "@/lib/timezone";

export type AdminDashboardTrendPoint = {
  creditsSpent: number;
  dateKey: string;
  failed: number;
  label: string;
  succeeded: number;
  total: number;
};

export type AdminDashboardData = {
  activeChannelCount: number;
  activeRedeemCodeCount: number;
  coordinationCount: number;
  failedPromptSourcesCount: number;
  featuredImagesCount: number;
  featuredVideosCount: number;
  inviteRemainingCount: number;
  pendingWorksCount: number;
  storage: {
    limitBytes: string;
    managedEnabled: boolean;
    usedBytes: string;
    usedRatio: number;
  } | null;
  takedownPendingCount: number;
  todayFailedGenerations: number;
  todayGenerations: number;
  todayNewUsers: number;
  totalChannelCount: number;
  totalGenerations: number;
  totalPromptCount: number;
  trend: AdminDashboardTrendPoint[];
  userCount: number;
};

async function safeCount(fn: () => Promise<number>): Promise<number> {
  try {
    return await fn();
  } catch {
    return 0;
  }
}

export async function getAdminShellSummary(admin: AdminAccess): Promise<AdminShellSummary> {
  function scopedCount(permission: AdminPermission | "owner", count: () => Promise<number>) {
    return hasAdminPermission(admin, permission) ? safeCount(count) : 0;
  }

  const [
    activeChannelCount,
    pendingImages,
    pendingVideos,
    takedownImages,
    takedownVideos,
    coordinationCount,
    failedPromptSourcesCount,
  ] = await Promise.all([
    scopedCount("owner", () => db.providerChannel.count({ where: { isActive: true } })),
    scopedCount("works.review", () =>
      db.generationImage.count({ where: { showcaseStatus: ShowcaseStatus.PENDING } }),
    ),
    scopedCount("works.review", () =>
      db.generatedVideo.count({ where: { showcaseStatus: ShowcaseStatus.PENDING } }),
    ),
    scopedCount("works.review", () =>
      db.generationImage.count({
        where: { showcaseStatus: ShowcaseStatus.TAKEDOWN_PENDING },
      }),
    ),
    scopedCount("works.review", () =>
      db.generatedVideo.count({
        where: { showcaseStatus: ShowcaseStatus.TAKEDOWN_PENDING },
      }),
    ),
    scopedCount("generations.manage", () =>
      db.generationJob.count({
        where: {
          contractVersion: { gte: 1 },
          handoffState: "UNKNOWN",
          status: GenerationStatus.FAILED,
        },
      }),
    ),
    scopedCount("prompts.manage", () =>
      db.promptSource.count({
        where: { isEnabled: true, status: "FAILED" },
      }),
    ),
  ]);

  const pendingWorks = pendingImages + pendingVideos + takedownImages + takedownVideos;
  const badges = {
    coordination: coordinationCount,
    failedPrompts: failedPromptSourcesCount,
    pendingWorks,
  };

  if (admin.isSuperAdmin && activeChannelCount === 0) {
    return {
      badges,
      statusHref: "/admin/settings/channels",
      statusLabel: "未启用生图渠道",
      statusTone: "attention",
    };
  }

  if (coordinationCount > 0) {
    return {
      badges,
      statusHref: "/admin/generations?status=COORDINATION",
      statusLabel: `${coordinationCount} 项任务待协调`,
      statusTone: "attention",
    };
  }

  if (failedPromptSourcesCount > 0) {
    return {
      badges,
      statusHref: "/admin/prompts",
      statusLabel: `${failedPromptSourcesCount} 个提示词源异常`,
      statusTone: "attention",
    };
  }

  return {
    badges,
    statusHref: admin.isSuperAdmin ? "/admin/settings/channels" : "/admin",
    statusLabel: admin.isSuperAdmin ? `${activeChannelCount} 渠道运行中` : "管理后台",
    statusTone: "healthy",
  };
}

export async function getAdminDashboardData(
  admin: AdminAccess,
  now: Date = new Date(),
): Promise<AdminDashboardData> {
  if (!hasAdminPermission(admin, "overview.read")) throw new AdminAccessError();

  const todayStart = getAppDayStart(now);
  const sevenDaysStart = getAppDayStart(now, -6);

  const [
    userCount,
    todayNewUsers,
    totalGenerations,
    todayGenerations,
    todayFailedGenerations,
    featuredImagesCount,
    featuredVideosCount,
    pendingImages,
    pendingVideos,
    takedownImages,
    takedownVideos,
    coordinationCount,
    failedPromptSourcesCount,
    totalPromptCount,
    activeChannelCount,
    totalChannelCount,
    inviteRemainingCount,
    activeRedeemCodeCount,
    recentJobs,
    storageOverview,
  ] = await Promise.all([
    db.user.count(),
    db.user.count({ where: { createdAt: { gte: todayStart } } }),
    db.generationJob.count(),
    db.generationJob.count({ where: { createdAt: { gte: todayStart } } }),
    db.generationJob.count({
      where: { createdAt: { gte: todayStart }, status: GenerationStatus.FAILED },
    }),
    db.generationImage.count({ where: { showcaseStatus: ShowcaseStatus.FEATURED } }),
    safeCount(() =>
      db.generatedVideo.count({ where: { showcaseStatus: ShowcaseStatus.FEATURED } }),
    ),
    db.generationImage.count({ where: { showcaseStatus: ShowcaseStatus.PENDING } }),
    safeCount(() =>
      db.generatedVideo.count({ where: { showcaseStatus: ShowcaseStatus.PENDING } }),
    ),
    db.generationImage.count({
      where: { showcaseStatus: ShowcaseStatus.TAKEDOWN_PENDING },
    }),
    safeCount(() =>
      db.generatedVideo.count({
        where: { showcaseStatus: ShowcaseStatus.TAKEDOWN_PENDING },
      }),
    ),
    db.generationJob.count({
      where: {
        contractVersion: { gte: 1 },
        handoffState: "UNKNOWN",
        status: GenerationStatus.FAILED,
      },
    }),
    db.promptSource.count({ where: { isEnabled: true, status: "FAILED" } }),
    db.promptLibraryItem.count(),
    admin.isSuperAdmin ? db.providerChannel.count({ where: { isActive: true } }) : 0,
    admin.isSuperAdmin ? db.providerChannel.count() : 0,
    db.inviteCode.count({ where: { claimedAt: null, usedAt: null } }),
    db.redeemCode.count({
      where: {
        isActive: true,
        OR: [{ batchId: null }, { batch: { isActive: true } }],
      },
    }),
    db.generationJob.findMany({
      select: {
        createdAt: true,
        creditsSpent: true,
        status: true,
      },
      where: { createdAt: { gte: sevenDaysStart } },
    }),
    admin.isSuperAdmin ? getStorageManagementOverview().catch(() => null) : null,
  ]);

  const buckets = new Map<string, AdminDashboardTrendPoint>();
  for (let offset = 6; offset >= 0; offset -= 1) {
    const day = getAppDayStart(now, -offset);
    const key = formatAppDateKey(day);
    buckets.set(key, {
      creditsSpent: 0,
      dateKey: key,
      failed: 0,
      label: formatAppShortDayLabel(day),
      succeeded: 0,
      total: 0,
    });
  }

  for (const job of recentJobs) {
    const key = formatAppDateKey(job.createdAt);
    const bucket = buckets.get(key);
    if (!bucket) continue;
    bucket.total += 1;
    if (job.status === GenerationStatus.SUCCEEDED) {
      bucket.succeeded += 1;
      bucket.creditsSpent += Math.max(0, job.creditsSpent);
    } else if (job.status === GenerationStatus.FAILED) {
      bucket.failed += 1;
    }
  }

  let storage: AdminDashboardData["storage"] = null;
  if (storageOverview) {
    const used = Number(storageOverview.usedBytes) || 0;
    const limit = Number(storageOverview.policy.limitBytes) || 1;
    storage = {
      limitBytes: storageOverview.policy.limitBytes,
      managedEnabled: storageOverview.managedEnabled,
      usedBytes: storageOverview.usedBytes,
      usedRatio: Math.min(1, Math.max(0, used / limit)),
    };
  }

  return {
    activeChannelCount,
    activeRedeemCodeCount,
    coordinationCount,
    failedPromptSourcesCount,
    featuredImagesCount,
    featuredVideosCount,
    inviteRemainingCount,
    pendingWorksCount: pendingImages + pendingVideos,
    storage,
    takedownPendingCount: takedownImages + takedownVideos,
    todayFailedGenerations,
    todayGenerations,
    todayNewUsers,
    totalChannelCount,
    totalGenerations,
    totalPromptCount,
    trend: Array.from(buckets.values()),
    userCount,
  };
}
