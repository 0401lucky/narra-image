import { redirect } from "next/navigation";

import { getCheckInSummary } from "@/lib/benefits/config";
import { db } from "@/lib/db";
import { serializeUser } from "@/lib/prisma-mappers";
import { getCurrentUserRecord } from "@/lib/server/current-user";
import { getPublicTurnstileConfig } from "@/lib/auth/turnstile";
import { GENERATION_PROMPT_MAX_LENGTH } from "@/lib/generation/limits";
import { loginRemixHref, readRemixWorkId } from "@/lib/remix-intent";
import { getEnv } from "@/lib/env";
import { GeneratorStudio } from "@/components/create/generator-studio";
import { SiteHeader } from "@/components/marketing/site-header";
import { getActiveChannels } from "@/lib/providers/built-in-provider";
import { failStalePendingGenerationJobs } from "@/lib/generation/job-refund";
import { listStudioGenerations } from "@/lib/server/studio-generations";

export const dynamic = "force-dynamic";

type CreatePageProps = {
  searchParams?: Promise<Record<string, string | string[] | undefined>> | Record<string, string | string[] | undefined>;
};

export default async function CreatePage({ searchParams }: CreatePageProps) {
  const params = await searchParams;
  const remixId = readRemixWorkId(params?.remix);
  const user = await getCurrentUserRecord();
  if (!user) {
    redirect(loginRemixHref(remixId));
  }

  await failStalePendingGenerationJobs({ userId: user.id });

  const [channels, checkInSummary, studioPage, savedProvider, turnstileConfig, remixWork] = await Promise.all([
    getActiveChannels(),
    getCheckInSummary(user.id),
    listStudioGenerations({ ownerId: user.id }),
    db.savedProviderConfig.findUnique({
      where: { userId: user.id },
      select: {
        baseUrl: true,
        id: true,
        label: true,
        model: true,
        models: true,
        updatedAt: true,
      },
    }),
    getPublicTurnstileConfig(),
    // Treat every visitor, including the author, as a public viewer for this handoff.
    remixId ? db.generationImage.findFirst({
      where: { id: remixId, showcaseStatus: "FEATURED", featuredAt: { not: null }, showPromptPublic: true },
      select: { job: { select: { prompt: true } } },
    }) : null,
  ]);

  const currentUser = serializeUser(user);
  const publicPrompt = remixWork?.job.prompt;
  const rawPrompt = Array.isArray(params?.prompt) ? params?.prompt[0] : params?.prompt;
  const initialPrompt = params?.remix === undefined && typeof rawPrompt === "string" ? rawPrompt.slice(0, GENERATION_PROMPT_MAX_LENGTH) : "";
  const env = getEnv();
  const serializedChannels = channels.map((ch) => ({
    gifModels: env.WORKER_CONTRACTS_V1_ENABLED ? ch.gifModels : [],
    gifFrameCount: ch.gifFrameCount,
    gifFrameCreditCost: ch.gifFrameCreditCost,
    creditCost: ch.creditCost,
    defaultModel: ch.defaultModel,
    id: ch.id,
    models: ch.models,
    name: ch.name,
  }));

  return (
    <main className="flex h-[100dvh] flex-col overflow-hidden bg-[#f5efe6]">
      <SiteHeader currentUser={currentUser} showCheckIn={false} activeHref="/create" />

      <section className="relative flex flex-1 flex-col overflow-hidden">
        <GeneratorStudio
          ownerId={user.id}
          canvasEnabled={env.CANVAS_ENABLED}
          checkInSummary={checkInSummary}
          currentUser={currentUser}
          initialPrompt={initialPrompt}
          remixOffer={remixId ? {
            id: remixId,
            prompt: publicPrompt?.trim() ? publicPrompt.slice(0, GENERATION_PROMPT_MAX_LENGTH) : null,
            truncated: (publicPrompt?.length ?? 0) > GENERATION_PROMPT_MAX_LENGTH,
          } : undefined}
          initialGenerations={studioPage.generations}
          initialHasMore={studioPage.hasMore}
          initialNextCursor={studioPage.nextCursor}
          channels={serializedChannels}
          savedProvider={
            savedProvider
              ? {
                  ...savedProvider,
                  updatedAt: savedProvider.updatedAt.toISOString(),
                }
              : null
          }
          turnstile={{
            isEnabled: turnstileConfig.isEnabled,
            siteKey: turnstileConfig.siteKey,
            protectGenerate: turnstileConfig.protectGenerate,
          }}
        />
      </section>
    </main>
  );
}
