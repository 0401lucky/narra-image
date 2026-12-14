import { revalidateTag } from "next/cache";

import { requireAdminRecord } from "@/lib/server/current-user";
import { jsonError, jsonOk, parseJsonBody } from "@/lib/server/http";
import { changeWorkShowcase, showcaseMutationError } from "@/lib/server/work-showcase-mutation";
import { getAdminWorkById } from "@/lib/server/works";
import { adminWorkReviewSchema } from "@/lib/validators";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const admin = await requireAdminRecord("works.review");
    const body = adminWorkReviewSchema.parse(await parseJsonBody(request));
    const { id } = await context.params;
    const updated = await changeWorkShowcase(id, body.mediaType, {
      actor: "reviewer",
      reviewerId: admin.id,
      action: body.action,
      reviewNote: body.reviewNote,
    });
    if (!updated) return jsonError("作品不存在", 404);

    revalidateTag("featured-works", "max");
    return jsonOk({
      work: body.mediaType === "video" ? null : await getAdminWorkById(id),
      mediaType: body.mediaType,
    });
  } catch (error) {
    return showcaseMutationError(error);
  }
}
