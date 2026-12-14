"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { useAdminToast } from "@/components/admin/hooks/use-admin-toast";
import { AdminConfirmDialog } from "@/components/admin/ui/admin-modal";
import { cn } from "@/lib/utils";

import { BENEFIT_INPUT } from "./constants";

type CreatorRiskActionProps =
  | { kind: "suspension"; authorId: string; paused: boolean }
  | { kind: "reversal"; authorId: string; workId: string; ledgerId: string; credits: number; label: string };

export function CreatorRiskAction(props: CreatorRiskActionProps) {
  const router = useRouter();
  const toast = useAdminToast();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const reverse = props.kind === "reversal";
  const title = reverse ? "全额追回" : props.paused ? "恢复激励" : "暂停激励";

  async function submit() {
    if (busy) return;
    if (!reason.trim()) {
      setError("请填写操作原因。");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const body = reverse
        ? { ledgerId: props.ledgerId, confirmed: true, reason: reason.trim() }
        : { authorId: props.authorId, paused: !props.paused, reason: reason.trim() };
      const response = await fetch(`/api/admin/benefits/creator/${props.kind}`, {
        method: reverse ? "POST" : "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const payload = await response.json() as { data?: unknown; error?: string };
      if (!response.ok || !payload.data) {
        setError(payload.error || "操作失败，请刷新后核对。");
        return;
      }
      setOpen(false);
      toast.success(`${title}成功`, "已记录本次操作。");
      router.refresh();
    } catch {
      setError("未能确认操作结果，请先刷新并核对记录。");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button
        type="button"
        className={cn(
          "w-fit rounded-full border bg-white px-3.5 py-2 text-xs font-semibold transition",
          reverse ? "border-rose-200 text-rose-700 hover:bg-rose-50" : "border-[#ebcebc] text-[#a34624] hover:bg-[#f9e6df]",
        )}
        onClick={() => { setReason(""); setError(null); setOpen(true); }}
      >
        {title}
      </button>
      <AdminConfirmDialog
        busy={busy}
        open={open}
        title={title}
        tone={reverse ? "danger" : props.paused ? "primary" : "warning"}
        description={reverse
          ? "仅对核实异常的发放记录进行全额扣减。余额不足则不扣分，追回不恢复资格和当日额度。"
          : props.paused
            ? "恢复后仅对新事件判断奖励，不补发暂停期间的积分。"
            : "仅停止发放新激励，不影响登录、投稿、点赞或原有积分。"}
        confirmLabel={reverse ? `确认扣减 ${props.credits} 分` : `确认${title}`}
        onClose={() => setOpen(false)}
        onConfirm={submit}
        error={error}
      >
        <div className="grid gap-1 rounded-xl bg-[#f8f3ec] p-3 text-sm break-all text-[var(--ink)]">
          <p>作者：{props.authorId}</p>
          {reverse ? (
            <>
              <p>作品：{props.workId}</p>
              <p>原流水：{props.ledgerId}</p>
              <p className="font-semibold text-rose-700">{props.label} · −{props.credits} 分</p>
            </>
          ) : null}
        </div>
        <label className="grid gap-1.5 text-sm font-medium">
          操作原因（必填，将写入审计）
          <textarea
            aria-label="操作原因"
            className={cn(BENEFIT_INPUT, "resize-y")}
            placeholder="请说明核实依据，不要填写敏感信息"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            rows={3}
            maxLength={300}
            required
          />
        </label>
      </AdminConfirmDialog>
    </>
  );
}
