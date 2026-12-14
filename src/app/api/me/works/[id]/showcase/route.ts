import { revalidateTag } from "next/cache";

import { requireCurrentUserRecord } from "@/lib/server/current-user";
import { jsonError, jsonOk, parseJsonBody } from "@/lib/server/http";
import { changeWorkShowcase, showcaseMutationError } from "@/lib/server/work-showcase-mutation";
import { getWorkById } from "@/lib/server/works";
import { workShowcaseUpdateSchema } from "@/lib/validators";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requireCurrentUserRecord();
    const body = workShowcaseUpdateSchema.parse(await parseJsonBody(request));
    const { id } = await context.params;
    const updated = await changeWorkShowcase(id, body.mediaType, {
      actor: "author",
      userId: user.id,
      action: body.action,
      showPromptPublic: body.showPromptPublic,
    });
    if (!updated) return jsonError("作品不存在", 404);

    revalidateTag("featured-works", "max");
    return jsonOk({
      work: body.mediaType === "video" ? null : await getWorkById(id),
      mediaType: body.mediaType,
    });
  } catch (error) {
    return showcaseMutationError(error);
  }
}
