import { getStorageCleanupOverview, storageAdminResponse } from "@/lib/storage/image-management";

export const dynamic = "force-dynamic";

export async function GET() {
  return storageAdminResponse("storage.cleanup", getStorageCleanupOverview);
}
