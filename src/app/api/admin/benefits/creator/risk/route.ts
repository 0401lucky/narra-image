import { getCreatorRiskReport } from "@/lib/benefits/creator-report";
import { db } from "@/lib/db";
import { creatorQueryParams } from "@/lib/server/admin-creator-benefits";
import { creatorRiskResponse } from "@/lib/server/admin-creator-risk";
import { creatorRiskQuerySchema } from "@/lib/validators";

export async function GET(request: Request) {
  return creatorRiskResponse("read", (actor) =>
    getCreatorRiskReport(db, creatorRiskQuerySchema.parse(creatorQueryParams(request)), actor));
}
