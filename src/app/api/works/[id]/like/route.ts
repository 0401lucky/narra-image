import { ShowcaseStatus } from "@prisma/client";

import { lockIncentiveImage, settleImageLike } from "@/lib/benefits/creator-settlement";
import { db } from "@/lib/db";
import { getCurrentUserRecord } from "@/lib/server/current-user";
import { jsonError, jsonOk } from "@/lib/server/http";
import { getImageAvailability, imageAvailabilityInclude } from "@/lib/storage/image-availability";
import { lockSharedImageReferenceEpoch } from "@/lib/storage/image-reference-lock";

export async function PUT(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const user = await getCurrentUserRecord();
    if (!user) {
      return jsonError("请先登录", 401);
    }

    const { id } = await context.params;
    const { searchParams } = new URL(_request.url);
    const isVideo = searchParams.get("mediaType") === "video";

    if (isVideo) {
      const video = await db.generatedVideo.findUnique({
        where: { id },
        select: { id: true, showcaseStatus: true },
      });
      if (!video || video.showcaseStatus !== ShowcaseStatus.FEATURED) {
        return jsonError("作品未公开，暂不能点赞", 404);
      }

      const result = await db.$transaction(async (tx) => {
        const existing = await tx.workLike.findUnique({
          where: { videoId_userId: { userId: user.id, videoId: id } },
        });
        const liked = !existing;
        if (existing) {
          await tx.workLike.delete({
            where: { videoId_userId: { userId: user.id, videoId: id } },
          });
        } else {
          await tx.workLike.create({ data: { userId: user.id, videoId: id } });
        }
        const likeCount = await tx.workLike.count({ where: { videoId: id } });
        return { likeCount, liked };
      });

      return jsonOk(result);
    }

    const result = await db.$transaction(async (tx) => {
      // Shared epoch → image → participants. User deletion takes the exclusive
      // epoch before locking the author and cascading to their images.
      await lockSharedImageReferenceEpoch(tx);
      await lockIncentiveImage(tx, id);
      const work = await tx.generationImage.findUnique({
        where: { id },
        select: {
          showcaseStatus: true,
          job: { select: { userId: true } },
          mediaAssetId: true,
          ...imageAvailabilityInclude,
        },
      });
      if (!work || work.showcaseStatus !== ShowcaseStatus.FEATURED) return null;

      const key = { userId: user.id, workId: id };
      const where = { workId_userId: key };
      const existing = await tx.workLike.findUnique({ where });
      if (existing) {
        // Only the public relationship toggles. The first-like fact survives.
        await tx.workLike.delete({ where });
      } else {
        await tx.workLike.create({ data: key });
        await settleImageLike(tx, {
          actorId: user.id,
          authorId: work.job.userId,
          workId: id,
          eligible: getImageAvailability(work) === "available",
        });
      }

      const likeCount = await tx.workLike.count({ where: { workId: id } });
      return { likeCount, liked: !existing };
    });

    if (!result) return jsonError("作品未公开，暂不能点赞", 404);
    return jsonOk(result);
  } catch {
    return jsonError("点赞操作失败，请稍后重试", 400);
  }
}
