import { GenerationStatus } from "@prisma/client";

import { db } from "@/lib/db";
import { requireAdminRecord } from "@/lib/server/current-user";
import { jsonAdminError, jsonOk } from "@/lib/server/http";

export async function POST() {
  try {
    await requireAdminRecord("generations.manage");

    const result = await db.generationJob.deleteMany({
      where: {
        attempts: { none: {} },
        contractVersion: { lt: 1 },
        status: GenerationStatus.FAILED,
      },
    });

    return jsonOk({ deleted: result.count });
  } catch (error) {
    return jsonAdminError(error, 403);
  }
}
