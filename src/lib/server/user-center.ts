import "server-only";

import { GenerationType } from "@prisma/client";

import { getOAuthProvider } from "@/lib/auth/oauth-config";
import { getCheckInSummary } from "@/lib/benefits/config";
import { db } from "@/lib/db";
import { serializeUser } from "@/lib/prisma-mappers";
import { getCreatorSummary } from "@/lib/server/creator-center";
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
  // Balance, income, expenses and their receipts must describe the same
  // snapshot even if a grant/reversal commits while this page is loading.
  const snapshot = await db.$transaction(async (tx) => {
    const userRecord = await tx.user.findUnique({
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
    if (!userRecord || userRecord.bannedAt) return null;

    // Each source can occupy the entire combined top 20. Refund time, not
    // creation time, determines which failed jobs belong in that window.
    const newest = [{ createdAt: "desc" }, { id: "desc" }] as const;
    const jobFields = {
      count: true,
      createdAt: true,
      creditsSpent: true,
      generationType: true,
      id: true,
      model: true,
      refundAppliedAt: true,
    } as const;
    const [creator, totalCheckIns, spentAgg, recentCheckIns, recentRedemptions, charges, refunds] = await Promise.all([
      getCreatorSummary(tx, userId),
      tx.checkInRecord.count({ where: { userId } }),
      tx.generationJob.aggregate({
        where: { userId, refundAppliedAt: null },
        _sum: { creditsSpent: true },
      }),
      tx.checkInRecord.findMany({
        where: { userId },
        orderBy: [...newest],
        take: 20,
        select: { createdAt: true, dateKey: true, id: true, rewardCredits: true },
      }),
      tx.redeemRedemption.findMany({
        where: { userId },
        orderBy: [...newest],
        take: 20,
        select: {
          code: { select: { code: true, note: true } },
          createdAt: true,
          id: true,
          rewardCredits: true,
        },
      }),
      tx.generationJob.findMany({
        where: { userId, creditsSpent: { gt: 0 }, refundAppliedAt: null },
        orderBy: [...newest],
        take: 20,
        select: jobFields,
      }),
      tx.generationJob.findMany({
        where: { userId, creditsSpent: { gt: 0 }, refundAppliedAt: { not: null } },
        orderBy: [{ refundAppliedAt: "desc" }, { id: "desc" }],
        take: 20,
        select: jobFields,
      }),
    ]);
    return { userRecord, creator, totalCheckIns, spentAgg, recentCheckIns, recentRedemptions, charges, refunds };
  }, { isolationLevel: "RepeatableRead" });
  if (!snapshot) return null;
  const { userRecord, creator, totalCheckIns, spentAgg, recentCheckIns, recentRedemptions, charges, refunds } = snapshot;

  const [
    worksCounts,
    checkInSummary,
    linuxdoProvider,
    videosTotal,
    canvasesTotal,
    activeApiKeys,
    likedWorksCount,
    savedProvider,
  ] = await Promise.all([
    getUserWorksCounts(userId),
    getCheckInSummary(userId),
    getOAuthProvider("linuxdo"),
    db.generatedVideo.count({ where: { job: { userId } } }),
    db.canvas.count({ where: { ownerId: userId, deletedAt: null } }),
    db.apiKey.count({ where: { userId, revokedAt: null } }),
    db.workLike.count({ where: { userId } }),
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
  ]);

  const activities: SerializedCreditActivity[] = [
    ...(creator?.history.items ?? []),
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
    ...[...charges, ...refunds].map((job) => {
      const refunded = job.refundAppliedAt != null;
      const typeLabel = formatGenerationTypeLabel(job.generationType);
      return {
        createdAt: (job.refundAppliedAt ?? job.createdAt).toISOString(),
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
    creator,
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
