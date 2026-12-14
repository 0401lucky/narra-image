"use client";

import { Save } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

import { useAdminToast } from "@/components/admin/hooks/use-admin-toast";
import { AdminConfirmDialog } from "@/components/admin/ui/admin-modal";
import { Alert } from "@/components/ui/alert";
import {
  CREATOR_RULE_IDS,
  CREATOR_RULE_LABELS,
  MILESTONE_IDS,
  PUBLICATION_IDS,
  creatorConfigSchema,
  type CreatorConfig,
  type CreatorRuleId,
} from "@/lib/benefits/creator-rules";

import { BENEFIT_INPUT } from "./constants";
import { describeCreatorChanges } from "./config-changes";
import { CreatorRuleRow } from "./creator-rule-row";

type CreatorRuleEditorProps = { initial: CreatorConfig; asOf: number };

export function CreatorRuleEditor({ initial, asOf }: CreatorRuleEditorProps) {
  const router = useRouter();
  const toast = useAdminToast();
  const [saved, setSaved] = useState(initial);
  const [draft, setDraft] = useState(initial);
  const [pending, setPending] = useState<CreatorConfig | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);

  function review(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const result = creatorConfigSchema.safeParse(draft);
    if (!result.success) {
      const issue = result.error.issues[0];
      const id = CREATOR_RULE_IDS.find((key) => key === issue.path[1]);
      if (id) {
        const row = document.getElementById(`creator-${id}`);
        if (row instanceof HTMLDetailsElement) row.open = true;
      }
      const reason = issue.code === "invalid_type" ? "请填写正整数" : issue.message;
      setError(id ? `${CREATOR_RULE_LABELS[id]}：${reason}` : `全局上限：${reason}`);
      return;
    }
    if (!describeCreatorChanges(saved, result.data).length) {
      toast.info("规则没有变化");
      return;
    }
    setError(null);
    setPending(result.data);
  }

  async function save() {
    if (!pending || busy) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/admin/benefits/creator", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(pending),
      });
      const result = (await response.json()) as { data?: { config?: unknown }; error?: string };
      if (!response.ok) {
        setConflict(response.status === 409);
        setError(result.error || "保存激励规则失败，请稍后重试。");
        return;
      }
      const config = creatorConfigSchema.parse(result.data?.config);
      setDraft(config);
      setSaved(config);
      toast.success("激励规则已保存", `当前版本 v${config.version}，已记录本次修改。`);
      router.refresh();
    } catch {
      setError("未能确认是否保存成功。请刷新并核对当前版本，再试一次。");
    } finally {
      setBusy(false);
      setPending(null);
    }
  }

  function row(id: CreatorRuleId) {
    return (
      <CreatorRuleRow
        key={id}
        id={id}
        asOf={asOf}
        rule={draft.rules[id]}
        changed={JSON.stringify(draft.rules[id]) !== JSON.stringify(saved.rules[id])}
        onChange={(patch) => setDraft((current) => ({
          ...current,
          rules: { ...current.rules, [id]: { ...current.rules[id], ...patch } },
        }))}
      />
    );
  }

  return (
    <form noValidate onSubmit={review} className="grid min-w-0 gap-5">
      <section className="studio-card grid gap-4 p-5 sm:grid-cols-2 md:p-6 xl:grid-cols-[1.5fr_1fr_1fr]">
        <div className="min-w-0 sm:col-span-2 xl:col-span-1">
          <h2 className="text-base font-semibold text-[var(--ink)]">每日上限</h2>
          <p className="mt-1 text-xs leading-relaxed text-[var(--ink-soft)]">
            按北京时间零点重置。各项共享积分上限，超额整笔跳过，不补发。签到和兑换不受影响。
          </p>
        </div>
        <label className="grid min-w-0 gap-1.5 text-xs font-medium text-[var(--ink-soft)]">
          每位作者每日激励上限（积分）
          <input
            type="number" min={1} required className={BENEFIT_INPUT}
            value={Number.isFinite(draft.dailyCreditLimit) ? draft.dailyCreditLimit : ""}
            onChange={(event) => setDraft({ ...draft, dailyCreditLimit: event.target.valueAsNumber })}
          />
        </label>
        <label className="grid min-w-0 gap-1.5 text-xs font-medium text-[var(--ink-soft)]">
          同一用户对同一作者的每日有效赞上限
          <input
            type="number" min={1} required className={BENEFIT_INPUT}
            value={Number.isFinite(draft.dailyContributionLimit) ? draft.dailyContributionLimit : ""}
            onChange={(event) => setDraft({ ...draft, dailyContributionLimit: event.target.valueAsNumber })}
          />
        </label>
      </section>
      <section className="studio-card min-w-0 p-5 md:p-6">
        <h2 className="text-base font-semibold text-[var(--ink)]">发布与分享</h2>
        <p className="mt-1 mb-2 text-xs leading-relaxed text-[var(--ink-soft)]">
          展开可编辑积分、次数和有效期。仅调整数值不会开启奖励，保存后才应用修改。
        </p>
        <div className="divide-y divide-[var(--line)]">{PUBLICATION_IDS.map(row)}</div>
      </section>
      <section className="studio-card min-w-0 p-5 md:p-6">
        <h2 className="text-base font-semibold text-[var(--ink)]">获赞与里程碑</h2>
        <p className="mt-1 mb-2 text-xs leading-relaxed text-[var(--ink-soft)]">
          三档门槛须逐级递增。关闭单赞奖励后，已开启的里程碑仍可独立发放；调低门槛不追溯。
        </p>
        <div className="divide-y divide-[var(--line)]">{row("IMAGE_LIKED")}{MILESTONE_IDS.map(row)}</div>
      </section>
      <div className="sticky bottom-3 z-10 grid gap-3 rounded-2xl border border-[var(--line)] bg-white p-3 shadow-md md:px-5">
        {error ? (
          <Alert>
            {error} {conflict ? (
              <button type="button" className="font-semibold underline" onClick={() => router.refresh()}>放弃草稿并刷新</button>
            ) : null}
          </Alert>
        ) : null}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="text-xs text-[var(--ink-soft)]">
            v{saved.version} · 已保存 {CREATOR_RULE_IDS.filter((id) => saved.rules[id].enabled).length} 项开启
            {describeCreatorChanges(saved, draft).length ? " · 有未保存修改" : ""}
          </span>
          <button
            type="submit"
            disabled={busy || conflict}
            className="inline-flex items-center justify-center gap-2 rounded-full bg-[#c25934] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#ad4c2a] disabled:opacity-55"
          >
            <Save className="size-4" aria-hidden /> 保存激励规则
          </button>
        </div>
      </div>
      <AdminConfirmDialog
        title="确认修改激励规则"
        description="保存后只影响新的合格事件，不重算历史积分。时间按北京时间显示。"
        open={pending !== null}
        onClose={() => setPending(null)}
        onConfirm={save}
        busy={busy}
        confirmLabel="确认保存"
        tone="primary"
      >
        <ul className="grid gap-2 text-sm break-words text-[var(--ink)]">
          {pending ? describeCreatorChanges(saved, pending).map((change) => <li key={change}>{change}</li>) : null}
        </ul>
      </AdminConfirmDialog>
    </form>
  );
}
