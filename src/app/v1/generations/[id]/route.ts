import { GenerationClientSource } from "@prisma/client";
import { NextResponse } from "next/server";

import { db } from "@/lib/db";
import { imageAvailabilityInclude } from "@/lib/storage/image-availability";
import { presentGenerationImage } from "@/lib/storage/image-presentation";
import { openAiError, unixSeconds } from "@/lib/external-api/http";
import {
  forwardGenerationQuery,
  isGatewayEnabled,
} from "@/lib/generation/gateway-client";
import { requireApiUser } from "@/lib/server/api-auth";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const auth = await requireApiUser(request);
    const { id } = await context.params;

    if (isGatewayEnabled()) {
      return await forwardGenerationQuery({ apiKeyId: auth.apiKey.id, jobId: id });
    }

    // Go inserts the job and consumes its precharge in one commit. Read both
    // sides of that handoff from one snapshot, including during gateway rollback.
    const { job, pending } = await db.$transaction(async (tx) => {
      const job = await tx.generationJob.findFirst({
        where: {
          apiKeyId: auth.apiKey.id,
          clientSource: GenerationClientSource.API,
          id,
        },
        include: {
          images: { include: imageAvailabilityInclude, orderBy: [{ createdAt: "asc" }, { id: "asc" }] },
        },
      });
      const pending = job ? null : await tx.gatewayGifPrecharge.findFirst({
        where: { jobId: id, apiKeyId: auth.apiKey.id, userId: auth.user.id },
        select: { createdAt: true, model: true },
      });
      return { job, pending };
    }, { isolationLevel: "RepeatableRead" });

    if (!job) {
      if (pending) {
        return NextResponse.json({
          id, created: unixSeconds(pending.createdAt), model: pending.model,
          object: "image.generation", status: "pending", error: null, images: [],
        });
      }
      return openAiError(Object.assign(new Error("生成任务不存在"), { status: 404, code: "GENERATION_NOT_FOUND" }));
    }

    return NextResponse.json({
      created: unixSeconds(job.createdAt),
      error: job.errorMessage,
      id: job.id,
      images: job.images.map((image) => {
        const presentation = presentGenerationImage(image);
        return {
          availability: presentation.availability,
          height: image.height,
          id: image.id,
          url: presentation.url || null,
          width: image.width,
        };
      }),
      model: job.model,
      object: "image.generation",
      status:
        job.status === "SUCCEEDED"
          ? "succeeded"
          : job.status === "FAILED"
            ? "failed"
            : "pending",
    });
  } catch (error) {
    return openAiError(error);
  }
}
