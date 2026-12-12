import { requireAdminRecord } from "@/lib/server/current-user";
import { jsonAdminError, jsonOk } from "@/lib/server/http";
import { updateBenefitConfig } from "@/lib/benefits/config";
import { benefitConfigSchema } from "@/lib/validators";

export async function PATCH(request: Request) {
  try {
    await requireAdminRecord("benefits.manage");
    const body = benefitConfigSchema.parse(await request.json());
    const config = await updateBenefitConfig({ checkInReward: body.checkInReward });

    return jsonOk({
      checkInReward: config.checkInReward,
    });
  } catch (error) {
    return jsonAdminError(error);
  }
}
