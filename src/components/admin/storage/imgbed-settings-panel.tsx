"use client";

import { CloudUpload, RefreshCw } from "lucide-react";
import { useRef, useState, type FormEvent } from "react";

import { AdminConfirmDialog } from "@/components/admin/ui/admin-modal";
import { AdminSwitch } from "@/components/admin/ui/admin-switch";
import { Alert } from "@/components/ui/alert";
import {
  canProbeImgBed, normalizeImgBedOrigin,
  type ImgBedRetryItem, type ImgBedSettings,
} from "@/lib/storage/imgbed-settings";
import { cn } from "@/lib/utils";
import { useImgBedSettings } from "./use-imgbed-settings";
import { storageTimestamp } from "./utils";

const inputClass = "mt-2 min-h-11 w-full min-w-0 rounded-xl border border-[var(--line)] bg-white/70 px-3 py-2.5 text-sm text-[var(--ink)] outline-none focus:border-[var(--accent)] disabled:opacity-50";
const button = "inline-flex min-h-11 items-center justify-center gap-2 rounded-full border border-[var(--line)] px-4 py-2 text-sm font-medium transition hover:border-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-50";
const statusLabel = { ACTIVE: "直传已生效", DISABLED: "直传已关闭", UNCONFIRMED: "等待服务确认", INVALID: "配置未生效" };
const testLabel = {
  PENDING: "验证排队中", RUNNING: "正在上传并回读测试图",
  SUCCEEDED: "连接正常，测试原图回读一致", FAILED: "验证失败", UNCERTAIN: "验证结果待核实",
};
const jobLabel = { PENDING: "待补传", RUNNING: "处理中", FAILED: "上传失败", UNCERTAIN: "待核实" };

type ImgBedSettingsPanelProps = { initial: ImgBedSettings };

export function ImgBedSettingsPanel({ initial }: ImgBedSettingsPanelProps) {
  const { saved, busy, feedback, probePending, perform, clearFeedback } = useImgBedSettings(initial);
  const [address, setAddress] = useState(initial.baseUrl);
  const [enabled, setEnabled] = useState(initial.isEnabled);
  const [clearToken, setClearToken] = useState(false);
  const [hasNewToken, setHasNewToken] = useState(false);
  const [confirm, setConfirm] = useState<"probe" | ImgBedRetryItem | null>(null);
  const token = useRef<HTMLInputElement>(null);
  const request = useRef<{ key: string; id: string } | null>(null);
  const changedOrigin = saved.hasToken && normalizeImgBedOrigin(address) !== saved.baseUrl;
  const canRetain = saved.hasToken && !changedOrigin && !clearToken;
  const dirty = address !== saved.baseUrl || enabled !== saved.isEnabled || clearToken || hasNewToken;
  const { probe, counts } = saved;
  const active = saved.effectiveStatus === "ACTIVE";

  function resetToken() {
    if (token.current) token.current.value = "";
    setHasNewToken(false);
  }

  function load(next: ImgBedSettings) {
    setAddress(next.baseUrl);
    setEnabled(next.isEnabled);
    setClearToken(false);
    resetToken();
  }

  async function refresh(page = 1) {
    const next = await perform({ method: "GET", page });
    if (next) load(next);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const next = await perform({
      method: "PUT",
      body: {
        mode: "DIRECT", baseUrl: address, isEnabled: enabled,
        uploadToken: clearToken ? "" : token.current?.value ?? "",
        clearToken, expectedUpdatedAt: saved.updatedAt,
      },
    }, "图床设置已保存。保存不会上传测试图。");
    if (next) load(next);
    else resetToken();
  }

  async function runAction() {
    if (!confirm || dirty || busy) return;
    setConfirm(null);
    const target = { expectedUpdatedAt: saved.updatedAt, expectedBaseUrl: saved.baseUrl };
    if (confirm === "probe") {
      // Reuse the request ID after a timeout. A reload also restores a running test.
      const key = JSON.stringify([target, probe?.updatedAt]);
      if (request.current?.key !== key) request.current = { key, id: crypto.randomUUID() };
      const next = await perform({
        method: "POST", body: { ...target, action: "probe", requestId: request.current.id },
      });
      if (next) request.current = null;
    } else {
      await perform({
        method: "POST",
        body: {
          ...target, action: confirm.action, imageId: confirm.imageId, expectedJobUpdatedAt: confirm.updatedAt,
        },
      }, confirm.action === "reconcile" ? "已请求再次回读核对，不会重新上传。" : "已加入补传队列，不会重新生图。");
    }
  }

  return (
    <section id="imgbed-direct" aria-labelledby="imgbed-title" className="studio-card min-w-0 rounded-[1.8rem] p-5 md:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="imgbed-title" className="flex items-center gap-2 text-xl font-semibold text-[var(--ink)]">
          <CloudUpload aria-hidden className="size-5 text-[#b54722]" />Telegram 原图存储
        </h2>
        <span role="status" className={cn(
          "rounded-full px-3 py-1 text-xs font-medium",
          active ? "bg-emerald-50 text-emerald-800" : "bg-[var(--surface-strong)] text-[var(--ink-soft)]",
        )}>
          {saved.source === "ENV" ? "环境变量" : "后台设置"} · {statusLabel[saved.effectiveStatus]}
        </span>
      </div>
      <p className="mt-2 text-sm leading-6 text-[var(--ink-soft)]">
        开启后，所有新生成的图片（含私人作品）将直接上传原图。站内可见性和提示词权限不变，但持有图床链接的人可查看原图。删除本站作品不会删除图床文件。
      </p>
      <dl className="mt-4 grid grid-cols-2 gap-4 rounded-2xl bg-[var(--surface-strong)] p-4 text-sm md:grid-cols-4">
        {[["图床图片", counts.stored], ["待补传", counts.pending], ["上传失败", counts.failed], ["写入待核实", counts.uncertain]].map(([label, value]) => (
          <div key={label}>
            <dt className="text-[var(--ink-soft)]">{label}</dt>
            <dd className="mt-1 text-lg font-semibold tabular-nums">{value} 张</dd>
          </div>
        ))}
      </dl>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--ink-soft)]">
        <p>按本站生成记录统计。{saved.reportedAt && <span suppressHydrationWarning>上次确认：{storageTimestamp(saved.reportedAt)}</span>}</p>
        <button type="button" className="inline-flex min-h-10 items-center gap-1 text-[#b54722] disabled:opacity-50"
          disabled={busy || dirty} onClick={() => void refresh(saved.page)}>
          <RefreshCw className="size-3.5" aria-hidden />刷新图床状态
        </button>
      </div>
      {saved.effectiveStatus === "INVALID" && <Alert variant="warning">请检查受管理存储、图床地址和令牌。后台配置异常时不会改用环境变量。</Alert>}
      <form method="post" onSubmit={save} className="mt-3 grid gap-4">
        <AdminSwitch label="启用原图直传" checked={enabled}
          disabled={busy || (!saved.managedEnabled && !enabled)}
          hint={saved.managedEnabled
            ? "直传失败时使用受管理存储兜底。不迁移历史图、参考图、画布导入素材或视频。"
            : "可先保存地址和令牌。启用直传前，需要先开启受管理图片存储。"}
          onCheckedChange={(value) => {
            setEnabled(value);
            setClearToken(false);
            clearFeedback();
          }} />
        <div className="grid min-w-0 gap-4 sm:grid-cols-2">
          <div className="min-w-0">
            <label htmlFor="imgbed-address" className="text-sm font-medium">图床地址</label>
            <input id="imgbed-address" className={inputClass} disabled={busy}
              value={address} placeholder="https://img.example.com" autoComplete="off"
              inputMode="url" autoCapitalize="none" spellCheck={false} maxLength={300}
              aria-describedby="imgbed-address-hint" required={enabled}
              onChange={(event) => {
                resetToken();
                setAddress(event.target.value);
                clearFeedback();
              }} />
            <p id="imgbed-address-hint" className="mt-2 text-xs leading-5 text-[var(--ink-soft)]">
              输入图床域名即可，使用 HTTPS，不要加 /upload。
            </p>
          </div>
          <div className="min-w-0">
            <label htmlFor="imgbed-token" className="text-sm font-medium">上传令牌</label>
            <input id="imgbed-token" ref={token} className={inputClass}
              type="password" autoComplete="new-password" spellCheck={false} autoCapitalize="none"
              disabled={busy || clearToken} required={!canRetain && !clearToken && (enabled || changedOrigin)}
              maxLength={4096} aria-describedby="imgbed-token-hint"
              placeholder={canRetain ? "已保存，留空不修改" : "请输入仅有上传权限的 API Token"}
              onChange={(event) => {
                setHasNewToken(Boolean(event.target.value));
                clearFeedback();
              }} />
            <p id="imgbed-token-hint" className="mt-2 text-xs leading-5 text-[var(--ink-soft)]">
              {clearToken ? "保存后将清除原令牌。" : changedOrigin
                ? "地址已更换，原令牌不会沿用，请重新填写。"
                : "令牌加密保存，不会回显。请使用仅有上传权限的令牌。"}
            </p>
          </div>
        </div>
        {!enabled && saved.hasToken && (
          <label className="flex min-h-10 items-center gap-2 text-sm">
            <input type="checkbox" checked={clearToken} disabled={busy}
              onChange={(event) => {
                resetToken();
                setClearToken(event.target.checked);
                clearFeedback();
              }} />
            清除已保存的令牌
          </label>
        )}
        {saved.source === "ENV" && <p className="text-xs leading-5 text-[var(--ink-soft)]">
          首次保存后以后台设置为准，即使关闭也不会回退。环境变量中的令牌不会导入，首次在此开启时请填写令牌。
        </p>}
        {feedback && <Alert variant={feedback.error ? "error" : "success"}>{feedback.text}</Alert>}
        <div className="flex flex-wrap items-center gap-3">
          <button type="submit" disabled={busy} className={cn(button, "border-transparent bg-[#b54722] px-5 text-white hover:bg-[#983918]")}>保存图床设置</button>
          <button type="button" className={button} onClick={() => setConfirm("probe")}
            disabled={busy || dirty || probePending || !canProbeImgBed(saved)}>测试连接并验证上传</button>
          {dirty && <button type="button" disabled={busy} className={button} onClick={() => {
            load(saved);
            clearFeedback();
          }}>放弃修改</button>}
        </div>
        {dirty && <p className="text-xs leading-5 text-[var(--ink-soft)]">请先保存设置并等服务确认，再进行真实试传。</p>}
        {probe && <Alert variant={probe.state === "SUCCEEDED" ? "success" : probePending ? "info" : "warning"}>
          {testLabel[probe.state]}。{probe.reason} <span suppressHydrationWarning>{storageTimestamp(probe.updatedAt)}</span>
        </Alert>}
      </form>
      {(saved.jobs.length > 0 || saved.page > 1) && <div className="mt-5 border-t border-[var(--line)] pt-4">
        <h3 className="font-semibold text-[var(--ink)]">补传任务</h3>
        <p className="mt-2 text-xs leading-5 text-[var(--ink-soft)]">
          {active ? "自动处理最多尝试 5 次，写入结果未知时只回读原地址。" : "直传未生效时暂停补传。"}补传不重新生图。
        </p>
        <ul className="divide-y divide-[var(--line)]">
          {saved.jobs.map((job) => <li key={job.imageId} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
            <div className="min-w-0 flex-1 basis-48">
              <p className="font-medium">{jobLabel[job.state]} · 图片 …{job.imageId.slice(-8)} · 已尝试 {job.attempts} 次</p>
              {job.reason && <p className="mt-1 text-xs leading-5 text-[var(--ink-soft)]">{job.reason}</p>}
            </div>
            {job.action && <button type="button" className={button}
              disabled={busy || dirty || !active} onClick={() => setConfirm(job)}>
              {job.action === "retry" ? "重新补传" : "再次核对"}
            </button>}
          </li>)}
        </ul>
        {(saved.page > 1 || saved.hasMore) && <div className="flex items-center gap-3 text-sm">
          <button type="button" className={button} disabled={busy || dirty || saved.page < 2} onClick={() => void refresh(saved.page - 1)}>上一页</button>
          第 {saved.page} 页
          <button type="button" className={button} disabled={busy || dirty || !saved.hasMore} onClick={() => void refresh(saved.page + 1)}>下一页</button>
        </div>}
      </div>}
      <AdminConfirmDialog open={confirm !== null} onClose={() => setConfirm(null)} onConfirm={() => void runAction()} tone="warning"
        title={confirm === "probe" ? "上传真实测试图？" : confirm?.action === "retry" ? "重新补传这张图片？" : "再次核对图床原图？"}
        description={confirm === "probe"
          ? "将上传一张无用户内容的测试 PNG 并下载核对。测试文件会保留在图床，不会自动删除。"
          : confirm?.action === "retry" ? "补传会上传已生成的原图，持有图床链接的人可以查看。"
          : "只回读之前的图床地址核对内容，不会重新上传。"}
        confirmLabel={confirm === "probe" ? "确认试传" : confirm?.action === "retry" ? "确认补传" : "确认核对"}>
        {confirm && (confirm === "probe" || confirm.action === "retry") && <p className="break-all text-sm">{saved.baseUrl}</p>}
      </AdminConfirmDialog>
    </section>
  );
}
