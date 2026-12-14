import { redirect } from "next/navigation";

import { SiteHeader } from "@/components/marketing/site-header";
import { resolveSettingsTab } from "@/components/settings/constants";
import { PersonalCenter } from "@/components/settings/personal-center";
import type { SettingsQueryNotice } from "@/components/settings/types";
import { getCurrentUserRecord } from "@/lib/server/current-user";
import { getUserCenterData } from "@/lib/server/user-center";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "个人中心 — Narra Image",
  description: "管理你的个人资料、积分与福利记录、账号安全设置以及创作资产。",
};

export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await getCurrentUserRecord();
  if (!user) {
    redirect("/login");
  }

  const [params, centerData] = await Promise.all([
    searchParams,
    getUserCenterData(user.id),
  ]);

  if (!centerData) {
    redirect("/login");
  }

  const rawTab = Array.isArray(params.tab) ? params.tab[0] : params.tab;
  const initialTab = resolveSettingsTab(rawTab);

  const queryNotice: SettingsQueryNotice | null =
    params.linked === "linuxdo"
      ? { hint: "linked", message: "已成功绑定 LinuxDo 账号" }
      : typeof params.error === "string" && params.error.length > 0
        ? { hint: "error", message: params.error }
        : null;

  return (
    <main className="pb-20">
      <SiteHeader activeHref="/settings" currentUser={centerData.user} />

      <section className="mx-auto grid max-w-7xl grid-cols-1 gap-6 px-4 pb-12 pt-8 sm:px-5 md:px-8">
        <PersonalCenter
          data={centerData}
          initialTab={initialTab}
          queryNotice={queryNotice}
        />
      </section>
    </main>
  );
}
