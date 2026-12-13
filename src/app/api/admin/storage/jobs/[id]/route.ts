import { getStorageCleanupJob, storageAdminResponse } from "@/lib/storage/image-management";
import { imageCleanupJobQuerySchema } from "@/lib/validators";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  return storageAdminResponse("storage.cleanup", async (admin, repository) => {
    const { id } = await context.params;
    const query = imageCleanupJobQuerySchema.parse({ ...Object.fromEntries(new URL(request.url).searchParams), jobId: id });
    return getStorageCleanupJob(admin, query, repository);
  });
}
