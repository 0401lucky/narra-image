import { creatorAdminResponse, creatorQueryParams, listCreatorConfigAudits } from "@/lib/server/admin-creator-benefits";
import { creatorAuditQuerySchema } from "@/lib/validators";

export async function GET(request: Request) {
  return creatorAdminResponse(() => listCreatorConfigAudits(creatorAuditQuerySchema.parse(creatorQueryParams(request))));
}
