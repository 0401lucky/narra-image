"use client";

import { ChevronDown } from "lucide-react";

import { AdminSwitch } from "@/components/admin/ui/admin-switch";
import {
  CREATOR_RULE_LABELS,
  isCreatorRuleActive,
  type CreatorRule,
  type CreatorRuleId,
} from "@/lib/benefits/creator-rules";
import { cn } from "@/lib/utils";

import { BENEFIT_INPUT, RULE_FIELDS, RULE_HINTS } from "./constants";

type CreatorRuleRowProps = {
  id: CreatorRuleId;
  rule: CreatorRule;
  asOf: number;
  changed: boolean;
  onChange: (patch: Partial<CreatorRule>) => void;
};

function toBeijingInput(iso: string | null) {
  if (!iso || !Number.isFinite(Date.parse(iso))) return "";
  return new Date(Date.parse(iso) + 8 * 3_600_000).toISOString().slice(0, 19);
}

function ruleStatus(rule: CreatorRule, asOf: number) {
  if (!rule.enabled) return "已关闭";
  if (isCreatorRuleActive(rule, new Date(asOf))) return "生效中";
  return rule.startsAt && Date.parse(rule.startsAt) > asOf ? "待生效" : "已到期";
}

export function CreatorRuleRow({ id, rule, asOf, changed, onChange }: CreatorRuleRowProps) {
  const label = CREATOR_RULE_LABELS[id];
  const editableNumbers = [
    "credits",
    ...(id === "IMAGE_PUBLIC" || id === "PROMPT_SHARED" || id === "IMAGE_LIKED" ? ["dailyLimit" as const] : []),
    ...(id === "IMAGE_LIKED" ? ["workLimit" as const] : []),
    ...(rule.threshold !== null ? ["threshold" as const] : []),
  ] as const;
  return (
    <div className="relative min-w-0 py-1.5">
      <div className="absolute top-6 right-0">
        <AdminSwitch ariaLabel={`开启${label}`} checked={rule.enabled} onCheckedChange={(enabled) => onChange({ enabled })} />
      </div>
      <details id={`creator-${id}`} className="group">
        <summary className="flex cursor-pointer list-none items-start gap-2 rounded-xl py-4 pr-14 focus-visible:outline-[#c25934]">
          <ChevronDown aria-hidden className="mt-1 size-4 shrink-0 text-[var(--ink-soft)] transition-transform group-open:rotate-180" />
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-semibold text-[var(--ink)]">{label}</span>
              <span className="font-mono text-sm font-semibold text-[var(--admin-ink-credit)] tabular-nums">
                +{Number.isFinite(rule.credits) ? rule.credits : "—"} 分
              </span>
              <span className={cn("rounded-full px-2 py-0.5 text-[11px]", rule.enabled ? "bg-[#f9e6df] text-[#a34624]" : "bg-stone-100 text-stone-600")}>
                {changed ? "待保存" : ruleStatus(rule, asOf)}
              </span>
            </div>
            <p className="text-xs leading-relaxed text-[var(--ink-soft)]">
              {rule.threshold !== null && Number.isFinite(rule.threshold) ? `满 ${rule.threshold} 个有效赞 · ` : null}
              {rule.dailyLimit !== null ? `每天最多 ${rule.dailyLimit} 次 · ` : null}
              {RULE_HINTS[id]}
            </p>
          </div>
        </summary>
        <div className="mb-3 grid min-w-0 grid-cols-1 gap-4 rounded-2xl bg-[#f9f5ed] p-4 sm:grid-cols-2 lg:grid-cols-3">
          {editableNumbers.map((key) => {
            const optional = key === "dailyLimit" || key === "workLimit";
            return (
              <label key={key} className="grid min-w-0 gap-1.5 text-xs font-medium text-[var(--ink-soft)]">
                {RULE_FIELDS[key]}{optional ? "（留空不限）" : ""}
                <input
                  type="number"
                  min={1}
                  step={1}
                  required={!optional}
                  aria-label={`${label} · ${RULE_FIELDS[key]}`}
                  value={Number.isFinite(rule[key]) ? rule[key] ?? "" : ""}
                  onChange={(event) => onChange({ [key]: optional && !event.target.value ? null : event.target.valueAsNumber })}
                  className={cn(BENEFIT_INPUT, "font-mono tabular-nums")}
                />
              </label>
            );
          })}
          {(["startsAt", "endsAt"] as const).map((key) => (
            <label key={key} className="grid min-w-0 gap-1.5 text-xs font-medium text-[var(--ink-soft)]">
              {RULE_FIELDS[key]}（北京，{key === "startsAt" ? "含" : "不含"}）
              <input
                type="datetime-local"
                aria-label={`${label} · ${RULE_FIELDS[key]}`}
                value={toBeijingInput(rule[key])}
                step={1}
                className={BENEFIT_INPUT}
                onChange={(event) => {
                  const value = event.target.value;
                  onChange({ [key]: value ? `${value}${value.length === 16 ? ":00" : ""}+08:00` : null });
                }}
              />
            </label>
          ))}
          <label className="col-span-full grid min-w-0 gap-1.5 text-xs font-medium text-[var(--ink-soft)]">
            规则说明（对作者可见，最多 300 字）
            <textarea
              aria-label={`${label} · 规则说明`}
              value={rule.description}
              rows={2}
              maxLength={300}
              className={cn(BENEFIT_INPUT, "resize-y")}
              onChange={(event) => onChange({ description: event.target.value })}
            />
          </label>
        </div>
      </details>
    </div>
  );
}
