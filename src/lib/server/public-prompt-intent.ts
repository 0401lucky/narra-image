import "server-only";

import { db } from "@/lib/db";
import { readPublicPromptIntent } from "@/lib/public-prompt-intent";

export async function resolvePublicPromptIntent(value: unknown): Promise<string | null> {
  const intent = readPublicPromptIntent(value);
  if (!intent) return null;
  if (intent.source === "library") {
    const item = await db.promptLibraryItem.findFirst({
      where: { id: intent.id, source: { isEnabled: true } },
      select: { prompt: true },
    });
    return item?.prompt ?? null;
  }
  // Revalidate public visibility even for the owner. Never expose negative
  // prompts, private reference images, drafts, or reviewer metadata.
  const work = await db.generationImage.findFirst({
    where: {
      id: intent.id,
      showcaseStatus: "FEATURED",
      featuredAt: { not: null },
      showPromptPublic: true,
    },
    select: { job: { select: { prompt: true } } },
  });
  return work?.job.prompt ?? null;
}
