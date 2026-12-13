import { HardDrive } from "lucide-react";

import { requireAdminPage } from "@/app/admin/require-admin-page";
import { StorageManager } from "@/components/admin/storage/storage-manager";
import { AdminPageHeader } from "@/components/admin/ui/admin-page-header";
import { Alert } from "@/components/ui/alert";
import { getStorageCleanupJob, getStorageCleanupOverview } from "@/lib/storage/image-management";
import { imageCleanupJobQuerySchema } from "@/lib/validators";

export const dynamic = "force-dynamic";
export const metadata = { title: "图片清理 — Narra Image" };

async function loadCleanup(admin: Awaited<ReturnType<typeof requireAdminPage>>, job?: string) {
  const overview = await getStorageCleanupOverview(admin);
  const requested = job ? imageCleanupJobQuerySchema.safeParse({ jobId: job }) : null;
  const selected = requested?.success ? await getStorageCleanupJob(admin, requested.data) : null;
  const initialJob = selected ?? overview.recentJobs.find(
    (item) => item.state !== "PREVIEW" && item.state !== "EXPIRED",
  ) ?? null;
  return { initialOverview: overview, initialJob };
}

export default async function StorageCleanupPage({
  searchParams,
}: {
  searchParams: Promise<{ job?: string }>;
}) {
  const admin = await requireAdminPage("/admin/storage-cleanup");
  const { job } = await searchParams;
  const data = await loadCleanup(admin, job).catch(() => null);

  return (
    <main className="pb-16">
      <section className="mx-auto grid max-w-7xl gap-6 px-5 pt-7 md:px-8">
        <AdminPageHeader
          eyebrow="Storage / Cleanup"
          icon={HardDrive}
          title="图片清理"
          description="手动清理全站可回收的历史图片。请先预览范围，确认删除后无法恢复。"
        />
        {data ? (
          <StorageManager cleanupOnly {...data} />
        ) : (
          <Alert title="图片清理暂不可用">请稍后刷新重试。</Alert>
        )}
      </section>
    </main>
  );
}
