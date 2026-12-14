import { Gift } from "lucide-react";

import { requireAdminPage } from "@/app/admin/require-admin-page";
import { BENEFITS_TABS } from "@/components/admin/benefits/constants";
import { CheckInPanel } from "@/components/admin/benefits/check-in-panel";
import { CreatorHistory } from "@/components/admin/benefits/creator-history";
import { CreatorRiskPanel } from "@/components/admin/benefits/creator-risk-panel";
import { CreatorRuleEditor } from "@/components/admin/benefits/creator-rule-editor";
import { AdminPageHeader } from "@/components/admin/ui/admin-page-header";
import { AdminLinkTabs } from "@/components/admin/ui/admin-tabs";
import { Alert } from "@/components/ui/alert";
import { hasAdminPermission } from "@/lib/admin-permissions";
import { getCreatorConfig } from "@/lib/benefits/creator-config";
import { db } from "@/lib/db";
import { creatorBenefitsTabSchema } from "@/lib/validators";

export const dynamic = "force-dynamic";

type AdminBenefitsPageProps = {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
};

async function loadCreatorEditor() {
  const initial = await getCreatorConfig(db);
  return { initial, asOf: Date.now() };
}

export default async function AdminBenefitsPage(props: AdminBenefitsPageProps) {
  const admin = await requireAdminPage("/admin/benefits");
  const access = { isSuperAdmin: admin.isSuperAdmin, adminPermissions: admin.adminPermissions };
  const { tab: requested, ...query } = (await props.searchParams) ?? {};
  const tab = creatorBenefitsTabSchema.safeParse(requested).data ?? "rules";
  const activeHref = BENEFITS_TABS.find((item) => item.value === tab)?.href ?? "/admin/benefits";
  const risk: Record<string, string> = {};
  for (const key of ["authorId", "workId", "from", "to", "page", "auditPage", "riskPage"]) {
    const value = query[key];
    if (typeof value === "string") risk[key] = value;
  }
  const editor = tab === "rules" ? await loadCreatorEditor().catch(() => null) : null;

  return (
    <main className="pb-16">
      <section className="mx-auto grid max-w-7xl grid-cols-1 gap-6 px-5 pt-7 md:px-8">
        <AdminPageHeader
          eyebrow="Benefits"
          icon={Gift}
          title="积分与激励"
          description="管理图片创作奖励与每日签到，核对发放和追回记录。"
        />
        <AdminLinkTabs
          layoutId="benefits-tabs"
          ariaLabel="积分与激励"
          activeHref={activeHref}
          items={BENEFITS_TABS}
        />
        {tab === "rules" ? (
          editor ? (
            <CreatorRuleEditor key={editor.initial.version} {...editor} />
          ) : <Alert>激励规则暂不可用，请确认数据库迁移已完成并刷新。</Alert>
        ) : null}
        {tab === "check-in" ? <CheckInPanel canReadUsers={hasAdminPermission(admin, "users.read")} /> : null}
        {tab === "ledger" || tab === "audit" ? <CreatorHistory tab={tab} query={query} access={access} /> : null}
        {tab === "risk" ? (
          <CreatorRiskPanel
            key={JSON.stringify(risk)}
            access={access}
            initialFilters={risk}
          />
        ) : null}
      </section>
    </main>
  );
}
