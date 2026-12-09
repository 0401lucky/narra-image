"use client";

import {
  Check,
  Copy,
  Download,
  Eye,
  Loader2,
  Minus,
  Plus,
  Trash2,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, useTransition } from "react";

import { Alert } from "@/components/ui/alert";
import { cn } from "@/lib/utils";
import {
  GenerationUsageLogTable as GenerationAdminList,
  getClientSourceLabel,
  getCreditLabel,
  getGenerationStatusBadge,
  getGenerationTypeLabel,
  getProviderModeLabel,
  isGenerationCoordinationRequired,
  type GenerationAdminJob,
} from "./generations/generation-usage-log-table";
import { useAdminToast } from "./hooks/use-admin-toast";
import { AdminConfirmDialog, AdminModal } from "./ui/admin-modal";
import { AdminSwitch } from "./ui/admin-switch";

export {
  GenerationAdminList,
  getClientSourceLabel,
  getCreditLabel,
  getGenerationStatusBadge,
  getGenerationTypeLabel,
  getProviderModeLabel,
  isGenerationCoordinationRequired,
  type GenerationAdminJob,
};

export function InviteCreator() {
  const router = useRouter();
  const toast = useAdminToast();
  const [isPending, startTransition] = useTransition();
  const [note, setNote] = useState("");
  const [isPublic, setIsPublic] = useState(false);
  const [count, setCount] = useState(10);
  const [error, setError] = useState<string | null>(null);
  const [createdCodes, setCreatedCodes] = useState<string[]>([]);
  const [createdBatchId, setCreatedBatchId] = useState<string | null>(null);
  const [copySuccess, setCopySuccess] = useState(false);

  async function downloadBatchTxt(batchId: string) {
    const exportRes = await fetch(`/api/admin/invites/batches/${batchId}/export`);
    if (!exportRes.ok) {
      toast.error("导出邀请码失败");
      return;
    }
    const dispo = exportRes.headers.get("Content-Disposition") ?? "";
    const match = dispo.match(/filename="([^"]+)"/);
    const filename = match?.[1] ?? `invite-codes-${batchId}.txt`;
    const blob = await exportRes.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  async function handleCopy(codes: string[]) {
    try {
      await navigator.clipboard.writeText(codes.join("\n"));
      setCopySuccess(true);
      toast.success("已复制全部邀请码", `共 ${codes.length} 个邀请码`);
      setTimeout(() => setCopySuccess(false), 2000);
    } catch {
      toast.error("复制失败", "请点击下载 .txt 导出");
    }
  }

  async function handleCreate() {
    setError(null);
    setCreatedCodes([]);
    setCreatedBatchId(null);
    const response = await fetch("/api/admin/invites", {
      body: JSON.stringify({ count, isPublic, note }),
      headers: { "Content-Type": "application/json" },
      method: "POST",
    });
    const result = (await response.json().catch(() => ({}))) as {
      data?: {
        batchId: string;
        claimPageUrl: string;
        codes: string[];
        message: string;
      };
      error?: string;
    };

    if (!response.ok) {
      const msg = result.error || "创建失败";
      setError(msg);
      toast.error("生成邀请码失败", msg);
      return;
    }

    if (result.data?.codes) {
      setCreatedCodes(result.data.codes);
      setCreatedBatchId(result.data.batchId);
      toast.success(
        "邀请码批次已生成",
        `共生成 ${result.data.codes.length} 个准入邀请码`,
      );
    }

    setNote("");
    setIsPublic(false);
    startTransition(() => {
      router.refresh();
    });
  }

  return (
    <section className="studio-card p-5 md:p-6">
      <h2 className="text-lg font-semibold text-[var(--ink)]">批量生成邀请码</h2>
      <p className="mt-1 text-sm text-[var(--ink-soft)]">
        每次批量生成会自动归入独立批次，可随时开启或关闭公开自助领取。
      </p>

      <div className="mt-4 grid gap-3.5 md:grid-cols-[1fr_180px]">
        <label className="grid gap-1.5">
          <span className="text-xs font-medium text-[var(--ink-soft)]">
            批次标题 / 渠道备注
          </span>
          <input
            value={note}
            onChange={(event) => setNote(event.target.value)}
            placeholder="例如：内测首批设计师邀请"
            className="rounded-xl border border-[var(--line)] bg-white px-3.5 py-2.5 text-sm outline-none"
          />
        </label>

        <label className="grid gap-1.5">
          <span className="text-xs font-medium text-[var(--ink-soft)]">
            生成数量（1 - 100）
          </span>
          <input
            type="number"
            min={1}
            max={100}
            value={count}
            onChange={(event) => setCount(Number(event.target.value))}
            className="rounded-xl border border-[var(--line)] bg-white px-3.5 py-2.5 font-mono text-sm font-semibold tabular-nums outline-none"
          />
        </label>
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-4 border-t border-[var(--line)] pt-4">
        <div className="flex items-center gap-3">
          <AdminSwitch
            ariaLabel="开放公开领取"
            checked={isPublic}
            onCheckedChange={setIsPublic}
          />
          <div>
            <span className="text-sm font-medium text-[var(--ink)]">
              同步开放至公开领取页（/invite-claim）
            </span>
          </div>
        </div>

        <button
          type="button"
          disabled={isPending}
          onClick={() => startTransition(() => void handleCreate())}
          className="inline-flex items-center gap-2 rounded-full bg-[#c25934] px-5 py-2.5 text-sm font-semibold text-white shadow-2xs transition hover:bg-[#ad4c2a] disabled:opacity-60"
        >
          {isPending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
          {isPending ? "创建中…" : "批量生成"}
        </button>
      </div>

      {error ? (
        <div className="mt-4">
          <Alert variant="error">{error}</Alert>
        </div>
      ) : null}

      {createdCodes.length > 0 ? (
        <div className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50/55 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm font-semibold text-emerald-900">
              已生成 {createdCodes.length} 个邀请码
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handleCopy(createdCodes)}
                className="inline-flex items-center gap-1.5 rounded-full border border-emerald-300 bg-white px-3 py-1.5 text-xs font-medium text-emerald-800 transition hover:bg-emerald-50"
              >
                <Copy className="size-3.5" aria-hidden />
                {copySuccess ? "已复制" : "复制全部"}
              </button>
              {createdBatchId ? (
                <button
                  type="button"
                  onClick={() => void downloadBatchTxt(createdBatchId)}
                  className="inline-flex items-center gap-1.5 rounded-full border border-emerald-300 bg-white px-3 py-1.5 text-xs font-medium text-emerald-800 transition hover:bg-emerald-50"
                >
                  <Download className="size-3.5" aria-hidden />
                  下载 .txt
                </button>
              ) : null}
            </div>
          </div>
          <div className="mt-2.5 flex flex-wrap gap-1.5">
            {createdCodes.slice(0, 12).map((code) => (
              <span
                key={code}
                className="rounded-lg border border-emerald-200 bg-white px-2.5 py-1 font-mono text-xs font-semibold text-[var(--ink)]"
              >
                {code}
              </span>
            ))}
            {createdCodes.length > 12 ? (
              <span className="rounded-lg bg-white/70 px-2.5 py-1 text-xs text-[var(--ink-soft)]">
                另有 {createdCodes.length - 12} 个
              </span>
            ) : null}
          </div>
        </div>
      ) : null}
    </section>
  );
}

export function InviteBatchToggle({
  batchId,
  isPublic,
}: {
  batchId: string;
  isPublic: boolean;
}) {
  const router = useRouter();
  const toast = useAdminToast();
  const [isPending, startTransition] = useTransition();

  async function handleToggle(nextPublic: boolean) {
    const response = await fetch(`/api/admin/invites/batches/${batchId}`, {
      body: JSON.stringify({ isPublic: nextPublic }),
      headers: { "Content-Type": "application/json" },
      method: "PATCH",
    });
    const result = (await response.json().catch(() => ({}))) as { error?: string };
    if (!response.ok) {
      toast.error("更新批次开放状态失败", result.error || "请稍后重试");
      return;
    }
    toast.success(nextPublic ? "已开放公开领取" : "已关闭公开领取");
    startTransition(() => {
      router.refresh();
    });
  }

  return (
    <div className="inline-flex items-center gap-2 rounded-full border border-[var(--line)] bg-white px-3 py-1.5">
      <span
        className={cn(
          "text-xs font-medium",
          isPublic ? "text-emerald-700" : "text-[var(--ink-soft)]",
        )}
      >
        {isPublic ? "公开领取中" : "未公开"}
      </span>
      <AdminSwitch
        size="sm"
        ariaLabel={isPublic ? "关闭公开领取" : "开放公开领取"}
        checked={isPublic}
        disabled={isPending}
        onCheckedChange={(next) => startTransition(() => void handleToggle(next))}
      />
    </div>
  );
}

export function InviteBatchDelete({
  batchId,
  remaining,
  total,
}: {
  batchId: string;
  remaining: number;
  total: number;
}) {
  const router = useRouter();
  const toast = useAdminToast();
  const [, startTransition] = useTransition();
  const [open, setOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const used = total - remaining;

  async function handleDelete() {
    setError(null);
    setDeleting(true);
    try {
      const response = await fetch(`/api/admin/invites/batches/${batchId}`, {
        method: "DELETE",
      });
      const result = (await response.json().catch(() => null)) as { error?: string } | null;

      if (!response.ok) {
        const msg = result?.error || "删除失败";
        setError(msg);
        toast.error("删除邀请批次失败", msg);
        return;
      }

      setOpen(false);
      toast.success("邀请码批次已删除");
      startTransition(() => {
        router.refresh();
      });
    } finally {
      setDeleting(false);
    }
  }

  return (
    <>
      <button
        type="button"
        disabled={deleting}
        onClick={() => {
          setError(null);
          setOpen(true);
        }}
        className="inline-flex items-center gap-1.5 rounded-full border border-rose-200 bg-white px-3 py-1.5 text-xs font-medium text-rose-600 transition hover:bg-rose-50 disabled:opacity-60"
        title="删除整个批次"
      >
        <Trash2 className="size-3.5" aria-hidden />
        删除批次
      </button>

      <AdminConfirmDialog
        open={open}
        onClose={() => {
          if (!deleting) setOpen(false);
        }}
        onConfirm={() => void handleDelete()}
        busy={deleting}
        tone="danger"
        title="删除邀请码批次"
        description={
          used > 0
            ? `确定要删除整个批次吗？共 ${total} 个邀请码（其中 ${used} 个已使用或已发放），删除后不可恢复。`
            : `确定要删除整个批次吗？共 ${total} 个邀请码将被一并清除，不可恢复。`
        }
        confirmLabel={deleting ? "删除中…" : "确认删除批次"}
        error={error}
      />
    </>
  );
}

export function InviteBatchCopy({ batchId }: { batchId: string }) {
  const toast = useAdminToast();
  const [copied, setCopied] = useState(false);
  const [isPending, startTransition] = useTransition();

  async function handleCopy() {
    const res = await fetch(`/api/admin/invites/batches/${batchId}/export`);
    if (!res.ok) {
      toast.error("获取可用邀请码失败", "该批次可能已无剩余可用码");
      return;
    }
    const text = await res.text();
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      toast.success("批次可用邀请码已复制");
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error("复制失败", "请使用下载 .txt 导出");
    }
  }

  return (
    <button
      type="button"
      disabled={isPending || copied}
      onClick={() => startTransition(() => void handleCopy())}
      className="inline-flex items-center gap-1.5 rounded-full border border-[var(--line)] bg-white px-3 py-1.5 text-xs font-medium text-[var(--ink-soft)] transition hover:border-[#c85a32] hover:text-[#c85a32] disabled:opacity-60"
      title="复制本批次所有可用邀请码"
    >
      {copied ? (
        <Check className="size-3.5 text-emerald-600" aria-hidden />
      ) : (
        <Copy className="size-3.5" aria-hidden />
      )}
      {copied ? "已复制" : isPending ? "复制中…" : "复制可用码"}
    </button>
  );
}

type InviteCodeData = {
  claimedAt: string | null;
  code: string;
  id: string;
  usedAt: string | null;
  usedBy: { email: string } | null;
};

type InviteBatchDetailResponse = {
  data?: {
    codes?: InviteCodeData[];
  };
  error?: string;
};

async function readInviteBatchCodes(response: Response) {
  const payload = (await response.json().catch(() => null)) as InviteBatchDetailResponse | null;
  if (!response.ok || !payload?.data) {
    throw new Error(payload?.error || "获取邀请码失败");
  }
  return payload.data.codes || [];
}

export function InviteBatchViewButton({
  batchId,
  title,
}: {
  batchId: string;
  title: string | null;
}) {
  const [isOpen, setIsOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        onClick={() => setIsOpen(true)}
        className="inline-flex items-center gap-1.5 rounded-full border border-[var(--line)] bg-white px-3 py-1.5 text-xs font-medium text-[var(--ink)] transition hover:border-[#c85a32] hover:text-[#c85a32]"
        title="查看批次内的邀请码详情"
      >
        <Eye className="size-3.5" aria-hidden />
        查看
      </button>

      {isOpen ? (
        <InviteBatchViewModal
          batchId={batchId}
          batchTitle={title}
          onClose={() => setIsOpen(false)}
        />
      ) : null}
    </>
  );
}

function InviteBatchViewModal({
  batchId,
  batchTitle,
  onClose,
}: {
  batchId: string;
  batchTitle: string | null;
  onClose: () => void;
}) {
  const toast = useAdminToast();
  const [codes, setCodes] = useState<InviteCodeData[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    async function fetchCodes() {
      setIsLoading(true);
      setError(null);
      try {
        const response = await fetch(`/api/admin/invites/batches/${batchId}`, {
          credentials: "same-origin",
        });
        const nextCodes = await readInviteBatchCodes(response);
        if (active) setCodes(nextCodes);
      } catch (err) {
        if (active) {
          setError(err instanceof Error ? err.message : "网络请求出错");
        }
      } finally {
        if (active) setIsLoading(false);
      }
    }
    void fetchCodes();
    return () => {
      active = false;
    };
  }, [batchId]);

  const availableCodes = useMemo(
    () => codes.filter((c) => !c.usedAt && !c.claimedAt),
    [codes],
  );

  const unavailableCodes = useMemo(
    () => codes.filter((c) => c.usedAt || c.claimedAt),
    [codes],
  );

  async function handleCopyCode(code: string) {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedCode(code);
      toast.success("邀请码已复制", code);
      setTimeout(() => setCopiedCode(null), 1500);
    } catch {
      toast.error("复制失败，请手动复制");
    }
  }

  return (
    <AdminModal
      open
      onClose={onClose}
      size="xl"
      eyebrow="INVITE BATCH"
      title={batchTitle || "未命名邀请批次"}
      description="点击任意可用邀请码即可复制；右侧展示已发放或完成注册的记录。"
    >
      {isLoading ? (
        <div className="flex items-center justify-center gap-2 py-12 text-sm text-[var(--ink-soft)]">
          <Loader2 className="size-5 animate-spin text-[#c85a32]" aria-hidden />
          <span>正在加载邀请码明细…</span>
        </div>
      ) : error ? (
        <Alert variant="error">{error}</Alert>
      ) : (
        <div className="grid gap-5 md:grid-cols-2">
          <div>
            <div className="mb-3 flex items-center justify-between">
              <h4 className="text-sm font-semibold text-[var(--ink)]">
                可用邀请码 ({availableCodes.length})
              </h4>
              <span className="text-xs text-[var(--ink-soft)]">点击卡片复制</span>
            </div>
            {availableCodes.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[var(--line)] p-8 text-center text-xs text-[var(--ink-soft)]">
                没有剩余可用的邀请码
              </div>
            ) : (
              <div className="premium-scrollbar grid max-h-96 grid-cols-2 gap-2 overflow-y-auto pr-1 sm:grid-cols-3">
                {availableCodes.map((c) => {
                  const isCopied = copiedCode === c.code;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => void handleCopyCode(c.code)}
                      className={cn(
                        "flex flex-col items-center justify-center rounded-xl border p-3 text-center transition",
                        isCopied
                          ? "border-emerald-300 bg-emerald-50 text-emerald-800"
                          : "border-[var(--line)] bg-white hover:border-[#c85a32]",
                      )}
                    >
                      <span className="font-mono text-xs font-semibold tracking-wide">
                        {c.code}
                      </span>
                      <span className="mt-1 inline-flex items-center gap-1 text-[10px] text-[var(--ink-soft)]">
                        {isCopied ? (
                          <>
                            <Check className="size-3 text-emerald-600" aria-hidden />
                            <span className="text-emerald-700">已复制</span>
                          </>
                        ) : (
                          <span>未使用</span>
                        )}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div>
            <h4 className="mb-3 text-sm font-semibold text-[var(--ink)]">
              已发放 / 已使用邀请码 ({unavailableCodes.length})
            </h4>
            {unavailableCodes.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[var(--line)] p-8 text-center text-xs text-[var(--ink-soft)]">
                尚无已发放或已使用的邀请码
              </div>
            ) : (
              <div className="premium-scrollbar max-h-96 space-y-2 overflow-y-auto pr-1">
                {unavailableCodes.map((c) => {
                  const isUsed = Boolean(c.usedAt);
                  const statusTime = c.usedAt || c.claimedAt;
                  return (
                    <div
                      key={c.id}
                      className="flex items-center justify-between rounded-xl border border-[var(--line)] bg-[#faf7f1] px-3.5 py-2.5"
                    >
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-semibold text-[var(--ink)]">
                          {c.code}
                        </span>
                        <span
                          className={cn(
                            "rounded-full px-2 py-0.5 text-[10px] font-semibold",
                            isUsed
                              ? "bg-[#ebe5dc] text-[#57534e]"
                              : "bg-amber-100 text-amber-800",
                          )}
                        >
                          {isUsed ? "已使用" : "已发放"}
                        </span>
                      </div>
                      <div className="min-w-0 text-right">
                        <p
                          className="truncate font-mono text-xs text-[var(--ink)]"
                          title={c.usedBy?.email}
                        >
                          {isUsed ? c.usedBy?.email || "未知账号" : "等待注册"}
                        </p>
                        {statusTime ? (
                          <p className="font-mono text-[10px] text-[var(--ink-soft)]">
                            {new Date(statusTime).toLocaleString("zh-CN", {
                              day: "numeric",
                              hour: "2-digit",
                              minute: "2-digit",
                              month: "numeric",
                            })}
                          </p>
                        ) : null}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </AdminModal>
  );
}

type CreditAdjusterProps = {
  currentCredits?: number;
  userId: string;
};

export function CreditAdjuster({
  currentCredits,
  userId,
}: CreditAdjusterProps) {
  const router = useRouter();
  const toast = useAdminToast();
  const [direction, setDirection] = useState<"add" | "deduct">("add");
  const [rawAmount, setRawAmount] = useState(50);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const absAmount = Math.max(1, Math.min(10000, Math.abs(Math.trunc(rawAmount)) || 1));
  const signedAmount = direction === "add" ? absAmount : -absAmount;
  const nextPreview =
    currentCredits !== undefined ? currentCredits + signedAmount : undefined;
  const insufficient = nextPreview !== undefined && nextPreview < 0;

  async function handleAdjust() {
    setError(null);

    const response = await fetch(`/api/admin/users/${userId}/credits`, {
      body: JSON.stringify({ amount: signedAmount }),
      headers: { "Content-Type": "application/json" },
      method: "PATCH",
    });
    const result = (await response.json().catch(() => ({}))) as {
      data?: { user?: { credits: number; email: string } };
      error?: string;
    };

    if (!response.ok) {
      const msg = result.error || "调整积分失败";
      setError(msg);
      toast.error("积分调整失败", msg);
      return;
    }

    toast.success(
      signedAmount > 0 ? `已发放 +${absAmount} 积分` : `已扣减 -${absAmount} 积分`,
      result.data?.user
        ? `当前最新余额：${result.data.user.credits.toLocaleString("zh-CN")} 积分`
        : undefined,
    );
    startTransition(() => {
      router.refresh();
    });
  }

  return (
    <div className="grid gap-1.5">
      <div className="flex flex-wrap items-center gap-1.5">
        <div className="inline-flex rounded-lg border border-[var(--line)] bg-[#f4ede1] p-0.5 text-xs">
          <button
            type="button"
            onClick={() => setDirection("add")}
            aria-label="增加积分模式"
            className={cn(
              "inline-flex items-center gap-0.5 rounded-md px-2 py-1 font-medium transition",
              direction === "add"
                ? "bg-white text-emerald-700 shadow-2xs"
                : "text-[var(--ink-soft)]",
            )}
          >
            <Plus className="size-3" aria-hidden />
            增加
          </button>
          <button
            type="button"
            onClick={() => setDirection("deduct")}
            aria-label="扣减积分模式"
            className={cn(
              "inline-flex items-center gap-0.5 rounded-md px-2 py-1 font-medium transition",
              direction === "deduct"
                ? "bg-white text-rose-600 shadow-2xs"
                : "text-[var(--ink-soft)]",
            )}
          >
            <Minus className="size-3" aria-hidden />
            扣减
          </button>
        </div>

        <input
          type="number"
          min={1}
          max={10000}
          aria-label="调整积分数量"
          value={absAmount}
          onChange={(event) => setRawAmount(Number(event.target.value))}
          className="w-20 rounded-lg border border-[var(--line)] bg-white px-2.5 py-1 text-center font-mono text-xs font-semibold tabular-nums outline-none"
        />

        <button
          type="button"
          disabled={isPending || insufficient}
          onClick={() => startTransition(() => void handleAdjust())}
          className={cn(
            "rounded-full px-3 py-1.5 text-xs font-semibold transition disabled:cursor-not-allowed disabled:opacity-50",
            direction === "add"
              ? "bg-[#c25934] text-white shadow-2xs hover:bg-[#ad4c2a]"
              : "border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100",
          )}
        >
          {isPending ? "提交中…" : direction === "add" ? `+${absAmount}` : `-${absAmount}`}
        </button>
      </div>

      {nextPreview !== undefined ? (
        <span
          className={cn(
            "font-mono text-[11px]",
            insufficient ? "text-rose-600" : "text-[var(--ink-soft)]",
          )}
        >
          {insufficient
            ? `余额不足（当前 ${currentCredits}）`
            : `变更预览：${currentCredits} → ${nextPreview}`}
        </span>
      ) : null}
      {error ? <span className="text-xs text-rose-600">{error}</span> : null}
    </div>
  );
}
