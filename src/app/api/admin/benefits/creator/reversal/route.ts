import { reverseCreatorLedger } from "@/lib/benefits/creator-risk";
import { db } from "@/lib/db";
import { creatorRiskResponse, parseCreatorRiskBody } from "@/lib/server/admin-creator-risk";

export async function POST(request: Request) {
  return creatorRiskResponse("reversal", async (actor) => {
    const body = await parseCreatorRiskBody(request);
    return db.$transaction((tx) => reverseCreatorLedger(tx, actor.id, body));
  });
}
