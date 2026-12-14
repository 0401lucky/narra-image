import { revalidateTag } from "next/cache";

import { requireAdminRecord } from "@/lib/server/current-user";
import { jsonOk, parseJsonBody } from "@/lib/server/http";
import { changeWorkShowcase, showcaseMutationError } from "@/lib/server/work-showcase-mutation";
import { adminWorkBatchReviewSchema } from "@/lib/validators";
import { ShowcaseConflictError } from "@/lib/work-showcase";

export async function POST(request: Request) {
  try {
    const admin = await requireAdminRecord("works.review");
    const body = adminWorkBatchReviewSchema.parse(await parseJsonBody(request));

    const updatedIds: string[] = [];
    const skippedIds: string[] = [];
    try {
      for (const item of body.items) {
        try {
          const updated = await changeWorkShowcase(item.id, item.mediaType, {
            actor: "reviewer",
            reviewerId: admin.id,
            action: body.action,
            reviewNote: body.reviewNote,
          });
          (updated ? updatedIds : skippedIds).push(item.id);
        } catch (error) {
          if (!(error instanceof ShowcaseConflictError)) throw error;
          skippedIds.push(item.id);
        }
      }
    } finally {
      // A later failure must not leave already committed works cached as private.
      if (updatedIds.length > 0) revalidateTag("featured-works", "max");
    }

    return jsonOk({
      skippedCount: skippedIds.length,
      skippedIds,
      updatedCount: updatedIds.length,
      updatedIds,
    });
  } catch (error) {
    return showcaseMutationError(error);
  }
}
