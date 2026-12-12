import { hasAdminPermission } from "@/lib/admin-permissions";
import { db } from "@/lib/db";
import { fromPrismaRole } from "@/lib/prisma-mappers";
import { requireAdminRecord } from "@/lib/server/current-user";
import { jsonAdminError, jsonError, jsonOk } from "@/lib/server/http";
import { imageAvailabilityInclude } from "@/lib/storage/image-availability";
import { presentGenerationImage } from "@/lib/storage/image-presentation";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const admin = await requireAdminRecord("users.read");
    const showKeys = hasAdminPermission(admin, "owner");
    const showBenefits = hasAdminPermission(admin, "benefits.manage");
    const showReviews = hasAdminPermission(admin, "moderation.read");
    const showGenerations = hasAdminPermission(admin, "generations.manage");
    const showInvites = hasAdminPermission(admin, "invites.manage");
    const showRedemptions = hasAdminPermission(admin, "redeemCodes.manage");
    const { id } = await context.params;

    const record = await db.user.findUnique({
      select: {
        _count: {
          select: {
            apiKeys: showKeys,
            canvases: true,
            checkInRecords: showBenefits,
            contentReviews: showReviews,
            generations: true,
            likedWorks: true,
            redeemRedemptions: showRedemptions,
          },
        },
        avatarUrl: true,
        bannedAt: true,
        createdAt: true,
        credits: true,
        email: true,
        id: true,
        nickname: true,
        oauthProvider: true,
        role: true,
      },
      where: { id },
    });

    if (!record) {
      return jsonError("用户不存在", 404);
    }

    // Keep the basic profile independent of other modules. Unselected sections
    // don't perform any corresponding queries, even for a single profile.
    const [apiKeys, checkInRecords, generations, inviteUsed, redeemRedemptions] = await Promise.all([
      showKeys
        ? db.apiKey.findMany({
            where: { userId: id },
            orderBy: { createdAt: "desc" },
            select: {
              _count: { select: { generations: true } },
              createdAt: true,
              id: true,
              keyPrefix: true,
              lastUsedAt: true,
              name: true,
              revokedAt: true,
            },
            take: 10,
          })
        : [],
      showBenefits
        ? db.checkInRecord.findMany({
            where: { userId: id },
            orderBy: { createdAt: "desc" },
            select: {
              createdAt: true,
              dateKey: true,
              id: true,
              rewardCredits: true,
            },
            take: 8,
          })
        : [],
      showGenerations
        ? db.generationJob.findMany({
            where: { userId: id },
            orderBy: { createdAt: "desc" },
            select: {
              createdAt: true,
              creditsSpent: true,
              errorMessage: true,
              generationType: true,
              id: true,
              images: {
                include: imageAvailabilityInclude,
                orderBy: { createdAt: "asc" },
                take: 1,
              },
              model: true,
              prompt: true,
              status: true,
            },
            take: 8,
          })
        : [],
      showInvites
        ? db.inviteCode.findUnique({
            where: { usedById: id },
            select: {
              batch: { select: { title: true } },
              code: true,
              note: true,
            },
          })
        : null,
      showRedemptions
        ? db.redeemRedemption.findMany({
            where: { userId: id },
            orderBy: { createdAt: "desc" },
            select: {
              code: { select: { code: true } },
              createdAt: true,
              id: true,
              rewardCredits: true,
            },
            take: 8,
          })
        : [],
    ]);

    return jsonOk({
      user: {
        apiKeys: apiKeys.map((key) => ({
          createdAt: key.createdAt.toISOString(),
          generationCount: key._count.generations,
          id: key.id,
          keyPrefix: key.keyPrefix,
          lastUsedAt: key.lastUsedAt?.toISOString() ?? null,
          name: key.name,
          status: key.revokedAt ? ("revoked" as const) : ("active" as const),
        })),
        avatarUrl: record.avatarUrl,
        banned: record.bannedAt !== null,
        bannedAt: record.bannedAt?.toISOString() ?? null,
        checkIns: checkInRecords.map((c) => ({
          createdAt: c.createdAt.toISOString(),
          dateKey: c.dateKey,
          id: c.id,
          rewardCredits: c.rewardCredits,
        })),
        counts: {
          apiKeys: showKeys ? record._count.apiKeys : 0,
          canvases: record._count.canvases,
          checkInRecords: showBenefits ? record._count.checkInRecords : 0,
          contentReviews: showReviews ? record._count.contentReviews : 0,
          generations: record._count.generations,
          likedWorks: record._count.likedWorks,
          redeemRedemptions: showRedemptions ? record._count.redeemRedemptions : 0,
        },
        createdAt: record.createdAt.toISOString(),
        credits: record.credits,
        email: record.email,
        id: record.id,
        inviteUsed: inviteUsed
          ? {
              batchTitle: inviteUsed.batch?.title ?? null,
              code: inviteUsed.code,
              note: inviteUsed.note,
            }
          : null,
        nickname: record.nickname,
        oauthProvider: record.oauthProvider,
        recentGenerations: generations.map((job) => {
          const firstImg = job.images[0];
          const presented = firstImg ? presentGenerationImage(firstImg) : null;
          return {
            createdAt: job.createdAt.toISOString(),
            creditsSpent: job.creditsSpent,
            errorMessage: job.errorMessage,
            generationType: job.generationType,
            id: job.id,
            model: job.model,
            prompt: job.prompt,
            status: job.status,
            thumbUrl:
              presented?.availability === "available" ? presented.url : null,
          };
        }),
        redemptions: redeemRedemptions.map((r) => ({
          code: r.code.code,
          createdAt: r.createdAt.toISOString(),
          id: r.id,
          rewardCredits: r.rewardCredits,
        })),
        role: fromPrismaRole(record.role),
      },
    });
  } catch (error) {
    return jsonAdminError(error);
  }
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const admin = await requireAdminRecord("owner");
    const { id } = await context.params;

    if (id === admin.id) {
      return jsonError("不能删除自己的账号", 400);
    }

    const user = await db.user.findUnique({
      select: { email: true, id: true, role: true },
      where: { id },
    });
    if (!user) {
      return jsonError("用户不存在", 404);
    }

    if (user.role === "ADMIN") {
      return jsonError("请先撤销该账号的管理员权限", 403);
    }

    const deleted = await db.user.deleteMany({ where: { id, role: "USER" } });
    if (!deleted.count) return jsonError("用户状态已改变，请刷新后重试", 409);

    return jsonOk({
      deleted: { email: user.email, id: user.id },
    });
  } catch (error) {
    return jsonAdminError(error);
  }
}
