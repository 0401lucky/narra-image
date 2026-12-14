import "server-only";

import type { Prisma } from "@prisma/client";
import { ZodError } from "zod";

import { AdminAccessError } from "@/lib/admin-permissions";
import { isAutoApproveShowcase } from "@/lib/benefits/config";
import { lockIncentiveImage, settleImagePublication } from "@/lib/benefits/creator-settlement";
import { db } from "@/lib/db";
import { jsonAdminError, jsonError } from "@/lib/server/http";
import { getVideoMutationTarget } from "@/lib/server/works";
import { getImageAvailability, imageAvailabilityInclude } from "@/lib/storage/image-availability";
import { lockImageReferenceEpoch } from "@/lib/storage/image-reference-lock";
import {
  applyAdminWorkReview,
  applyUserShowcaseAction,
  assertUserActionAllowed,
  ShowcaseConflictError,
  type AdminWorkReviewAction,
  type UserWorkShowcaseAction,
  type WorkShowcaseStatus,
} from "@/lib/work-showcase";

type Change =
  | { actor: "author"; userId: string; action: UserWorkShowcaseAction; showPromptPublic?: boolean }
  | { actor: "reviewer"; reviewerId: string; action: AdminWorkReviewAction; reviewNote?: string | null };

type Target = {
  showcaseStatus: WorkShowcaseStatus;
  featuredAt: Date | null;
};

async function prepareChange(target: Target, change: Change, tx?: Prisma.TransactionClient) {
  const currentStatus = target.showcaseStatus;
  if (change.actor === "reviewer") {
    return applyAdminWorkReview({
      action: change.action,
      currentFeaturedAt: target.featuredAt,
      currentStatus,
      reviewNote: change.reviewNote,
      reviewerId: change.reviewerId,
    });
  }

  if (change.action === "submit" && (await isAutoApproveShowcase(tx))) {
    const now = new Date();
    return {
      featuredAt: now,
      reviewNote: null,
      reviewedAt: now,
      reviewedById: null,
      showcaseStatus: "FEATURED" as const,
      showPromptPublic: change.showPromptPublic === true,
      submittedAt: now,
    };
  }

  return applyUserShowcaseAction({
    action: change.action,
    currentStatus,
    showPromptPublic: change.showPromptPublic,
  });
}

// Each image, including each batch item, owns one transaction. A missing or
// unauthorized target is indistinguishable; only a state conflict is skippable.
export async function changeWorkShowcase(id: string, mediaType: "image" | "video", change: Change) {
  if (mediaType === "video") {
    const target = await getVideoMutationTarget(id);
    if (!target || (change.actor === "author" && target.job.userId !== change.userId)) return false;
    const data = await prepareChange(target, change);
    await db.generatedVideo.update({ where: { id }, data });
    return true;
  }

  return db.$transaction(async (tx) => {
    // The showcase trigger maintains storage references. Take its epoch gate
    // before the image lock to avoid reversing the deletion/GC lock order.
    await lockImageReferenceEpoch(tx);
    await lockIncentiveImage(tx, id);
    const target = await tx.generationImage.findUnique({
      where: {
        id,
        ...(change.actor === "author" ? { job: { userId: change.userId } } : {}),
      },
      select: {
        ...imageAvailabilityInclude,
        mediaAssetId: true,
        featuredAt: true,
        showcaseStatus: true,
        showPromptPublic: true,
        job: { select: { userId: true, prompt: true } },
      },
    });
    if (!target || (change.actor === "author" && target.job.userId !== change.userId)) return false;

    // Validate under lock before consulting the auto-approval switch.
    if (change.action === "submit") assertUserActionAllowed(change.action, target.showcaseStatus);
    const data = await prepareChange(target, change, tx);
    const publishing = change.action === "submit" || change.action === "approve_feature";
    if (publishing && getImageAvailability(target) !== "available") {
      throw new ShowcaseConflictError("图片已清理或暂不可用，无法公开");
    }

    await tx.generationImage.update({ where: { id }, data, select: { id: true } });
    // Rejecting a takedown also writes FEATURED but never creates a publication.
    if (publishing && data.showcaseStatus === "FEATURED") {
      const consent = change.action === "submit" ? change.showPromptPublic : target.showPromptPublic;
      await settleImagePublication(tx, {
        authorId: target.job.userId,
        workId: id,
        promptShared: consent === true && target.job.prompt.trim() !== "",
      });
    }
    return true;
  });
}

export function showcaseMutationError(error: unknown) {
  if (error instanceof ShowcaseConflictError) return jsonError(error.message, 409);
  if (error instanceof Error && error.message === "请先登录") return jsonError(error.message, 401);
  if (
    error instanceof AdminAccessError || error instanceof ZodError ||
    (error instanceof Error && error.message === "请求体不是合法 JSON")
  ) {
    return jsonAdminError(error);
  }
  // An unexpected failure can contain private settlement or query details.
  return jsonError("作品状态更新失败，请稍后重试", 500);
}
