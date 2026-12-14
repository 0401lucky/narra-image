import { creatorAdminResponse, creatorQueryParams, listCreatorLedger } from "@/lib/server/admin-creator-benefits";
import { creatorLedgerQuerySchema } from "@/lib/validators";

export async function GET(request: Request) {
  return creatorAdminResponse(() => listCreatorLedger(creatorLedgerQuerySchema.parse(creatorQueryParams(request))));
}
