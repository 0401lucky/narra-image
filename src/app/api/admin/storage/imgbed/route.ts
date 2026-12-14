import { storageAdminResponse } from "@/lib/storage/image-management";
import { getImgBedSettings, saveImgBedSettings } from "@/lib/storage/imgbed-config";

export const dynamic = "force-dynamic";

export async function GET() {
  return storageAdminResponse("owner", getImgBedSettings);
}

export async function PUT(request: Request) {
  return storageAdminResponse("owner", async () => saveImgBedSettings(await request.json()));
}
