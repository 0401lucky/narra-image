import { setCreatorSuspension } from "@/lib/benefits/creator-risk";
import { db } from "@/lib/db";
import { creatorRiskResponse, parseCreatorRiskBody } from "@/lib/server/admin-creator-risk";

export async function PATCH(request: Request) {
  return creatorRiskResponse("suspension", async (actor) => {
    const body = await parseCreatorRiskBody(request);
    return db.$transaction((tx) => setCreatorSuspension(tx, actor.id, body));
  });
}
