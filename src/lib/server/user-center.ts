import "server-only";

import { GenerationType } from "@prisma/client";

import { getOAuthProvider } from "@/lib/auth/oauth-config";
import { getCheckInSummary } from "@/lib/benefits/config";
import { db } from "@/lib/db";
import { serializeUser } from "@/lib/prisma-mappers";
import { getUserWorksCounts } from "@/lib/server/works";
import type {
  SerializedCreditActivity,
  SerializedUserCenterData,
} from "@/lib/user-center-types";

function maskRedeemCode(code: string): string {
  const normalized = code.trim();
  if (normalized.length <= 6) return normalized;
  return `${normalized.slice(0, 4)}••••${normalized.slice(-2)}`;
}

function formatGenerationTypeLabel(type: GenerationType): string {
  switch (type) {
    case GenerationType.TEXT_TO_IMAGE:
      return "文生图";
    case GenerationType.IMAGE_TO_IMAGE:
      return "图生图";
    case GenerationType.TEXT_TO_VIDEO:
      return "文生视频";
    case GenerationType.IMAGE_TO_VIDEO:
      return "图生视频";
  }
}

export async function getUserCenterData(
  userId: string,
): Promise<SerializedUserCenterData | null> {
  const userRecord = await db.user.findUnique({
    where: { id: userId },
    select: {
      avatarUrl: true,
      bannedAt: true,
      createdAt: true,
      credits: true,
      email: true,
      id: true,
      nickname: true,
      oauthProvider: true,
      passwordHash: true,
      role: true,
    },
  });

  if (!userRecord || userRecord.bannedAt) {
    return null;
  }

  const [
    worksCounts,
    checkInSummary,
    linuxdoProvider,
    videosTotal,
    canvasesTotal,
    activeApiKeys,
    likedWorksCount,
    totalCheckIns,
    spentAgg,
    savedProvider,
    recentCheckIns,
    recentRedemptions,
    recentJobs,
  ] = await Promise.all([
    getUserWorksCounts(userId),
    getCheckInSummary(userId),
    getOAuthProvider("linuxdo"),
    db.generatedVideo.count({ where: { job: { userId } } }),
    db.canvas.count({ where: { ownerId: userId, deletedAt: null } }),
    db.apiKey.count({ where: { userId, revokedAt: null } }),
    db.workLike.count({ where: { userId } }),
    db.checkInRecord.count({ where: { userId } }),
    db.generationJob.aggregate({
      where: { userId, refundAppliedAt: null },
      _sum: { creditsSpent: true },
    }),
    db.savedProviderConfig.findUnique({
      where: { userId },
      select: {
        baseUrl: true,
        id: true,
        label: true,
        model: true,
        models: true,
        updatedAt: true,
      },
    }),
    db.checkInRecord.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      take: 10,
      select: {
        createdAt: true,
        dateKey: true,
        id: true,
        rewardCredits: true,
      },
    }),
    db.redeemRedemption.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      take: 10,
      select: {
        code: {
          select: {
            code: true,
            note: true,
          },
        },
        createdAt: true,
        id: true,
        rewardCredits: true,
      },
    }),
    db.generationJob.findMany({
      where: { userId, creditsSpent: { gt: 0 } },
      orderBy: { createdAt: "desc" },
      take: 12,
      select: {
        count: true,
        createdAt: true,
        creditsSpent: true,
        generationType: true,
        id: true,
        model: true,
        refundAppliedAt: true,
      },
    }),
  ]);

  const activities: SerializedCreditActivity[] = [
    ...recentCheckIns.map((item) => ({
      createdAt: item.createdAt.toISOString(),
      delta: item.rewardCredits,
      detail: `签到日期 ${item.dateKey}`,
      id: `checkin:${item.id}`,
      kind: "check_in" as const,
      title: "每日签到奖励",
    })),
    ...recentRedemptions.map((item) => ({
      createdAt: item.createdAt.toISOString(),
      delta: item.rewardCredits,
      detail: item.code.note
        ? `${item.code.note} · ${maskRedeemCode(item.code.code)}`
        : `兑换码 ${maskRedeemCode(item.code.code)}`,
      id: `redeem:${item.id}`,
      kind: "redeem" as const,
      title: "兑换码到账",
    })),
    ...recentJobs.map((job) => {
      const refunded = job.refundAppliedAt != null;
      const typeLabel = formatGenerationTypeLabel(job.generationType);
      return {
        createdAt: job.createdAt.toISOString(),
        delta: refunded ? 0 : -job.creditsSpent,
        detail: refunded
          ? `${job.model} · 已原路退还 ${job.creditsSpent} 积分`
          : `${job.model}${job.count > 1 ? ` × ${job.count}` : ""}`,
        id: `job:${job.id}`,
        kind: refunded ? ("refund" as const) : ("generation" as const),
        title: refunded ? `${typeLabel}失败退款` : `${typeLabel}消耗`,
      };
    }),
  ]
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
    .slice(0, 20);

  const serializedUser = serializeUser(userRecord);

  return {
    checkInSummary,
    creditActivities: activities,
    savedProvider: savedProvider
      ? {
          baseUrl: savedProvider.baseUrl,
          id: savedProvider.id,
          label: savedProvider.label,
          model: savedProvider.model,
          modelsCount: savedProvider.models.length,
          updatedAt: savedProvider.updatedAt.toISOString(),
        }
      : null,
    security: {
      hasPassword: userRecord.passwordHash != null,
      linuxdoEnabled: linuxdoProvider?.isEnabled ?? false,
      oauthProvider: userRecord.oauthProvider,
    },
    stats: {
      activeApiKeys,
      canvasesTotal,
      likedWorksCount,
      totalCheckIns,
      totalCreditsSpent: spentAgg._sum.creditsSpent ?? 0,
      videosTotal,
      worksFeatured: worksCounts.featured,
      worksPending: worksCounts.pending,
      worksTotal: worksCounts.total,
    },
    user: {
      ...serializedUser,
      createdAt: userRecord.createdAt.toISOString(),
    },
  };
}
