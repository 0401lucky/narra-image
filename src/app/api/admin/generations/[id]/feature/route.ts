import { revalidateTag } from "next/cache";

import { db } from "@/lib/db";
import { requireAdminRecord } from "@/lib/server/current-user";
import { jsonAdminError, jsonOk, parseJsonBody } from "@/lib/server/http";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const admin = await requireAdminRecord("works.review");
    const { featured } = (await parseJsonBody<{ featured?: boolean }>(request)) ?? {};
    const { id } = await context.params;

    const updatedJob = await db.generationJob.update({
      where: { id },
      data: {
        featuredAt: featured ? new Date() : null,
        featuredById: featured ? admin.id : null,
      },
      select: { id: true, featuredAt: true, featuredById: true },
    });

    revalidateTag("featured-works", "max");

    return jsonOk({
      generation: updatedJob,
    });
  } catch (error) {
    return jsonAdminError(error);
  }
}
