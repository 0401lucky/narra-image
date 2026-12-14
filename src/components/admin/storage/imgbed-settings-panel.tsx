"use client";

import { CloudUpload } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";

import { AdminSwitch } from "@/components/admin/ui/admin-switch";
import { Alert } from "@/components/ui/alert";
import { normalizeImgBedOrigin, type ImgBedSettings } from "@/lib/storage/imgbed-settings";
import { STORAGE_REQUEST_TIMEOUT_MS } from "./constants";

const inputClass = "mt-2 min-h-11 w-full min-w-0 rounded-xl border border-[var(--line)] bg-white/70 px-3 py-2.5 text-sm text-[var(--ink)] outline-none focus:border-[var(--accent)] disabled:opacity-50";

export function ImgBedSettingsPanel({ initial }: { initial: ImgBedSettings }) {
  const [saved, setSaved] = useState(initial);
  const [address, setAddress] = useState(initial.baseUrl);
  const [enabled, setEnabled] = useState(initial.isEnabled);
  const [clearToken, setClearToken] = useState(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ error: boolean; text: string } | null>(null);
  const token = useRef<HTMLInputElement>(null);
  const pending = useRef<AbortController | null>(null);
  const changedOrigin = saved.hasToken && normalizeImgBedOrigin(address) !== saved.baseUrl;
  const canRetain = saved.hasToken && !changedOrigin && !clearToken;

  useEffect(() => () => {
    pending.current?.abort();
    pending.current = null;
  }, []);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setFeedback(null);
    const timer = setTimeout(() => controller.abort(), STORAGE_REQUEST_TIMEOUT_MS);
    try {
      const response = await fetch("/api/admin/storage/imgbed", {
        method: "PUT",
        credentials: "same-origin",
        cache: "no-store",
        redirect: "error",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          baseUrl: address,
          isEnabled: enabled,
          uploadToken: clearToken ? "" : token.current?.value ?? "",
          clearToken,
          expectedUpdatedAt: saved.updatedAt,
        }),
        signal: controller.signal,
      });
      const result = await response.json() as { data?: ImgBedSettings; error?: string };
      if (pending.current !== controller) return;
      if (!response.ok || !result.data) {
        setFeedback({
          error: true,
          text: response.status === 409
            ? "图床设置已在其他页面更改，请刷新后核对。"
            : result.error || "图床设置未保存，请稍后重试。",
        });
        return;
      }
      setSaved(result.data);
      setAddress(result.data.baseUrl);
      setEnabled(result.data.isEnabled);
      setClearToken(false);
      setFeedback({ error: false, text: result.data.isEnabled
        ? "图床设置已保存。新生成的图片将排队归档，保存时不会试传图片。"
        : "图床设置已保存，归档已关闭。" });
    } catch {
      if (pending.current === controller) {
        setFeedback({ error: true, text: "暂时无法确认保存结果，请刷新后核对。" });
      }
    } finally {
      clearTimeout(timer);
      if (pending.current === controller) {
        if (token.current) token.current.value = "";
        pending.current = null;
        setBusy(false);
      }
    }
  }

  return (
    <section id="imgbed-archive" aria-labelledby="imgbed-title" className="studio-card min-w-0 rounded-[1.8rem] p-5 md:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="imgbed-title" className="flex items-center gap-2 text-xl font-semibold text-[var(--ink)]">
          <CloudUpload aria-hidden className="size-5 text-[#b54722]" />Telegram 图床归档
        </h2>
        <span className="rounded-full bg-[var(--surface-strong)] px-3 py-1 text-xs font-medium text-[var(--ink-soft)]">
          {!saved.configured ? "沿用部署配置" : saved.isEnabled ? "已开启" : "已关闭"}
        </span>
      </div>
      <p className="mt-2 text-sm leading-6 text-[var(--ink-soft)]">
        为新生成的图片额外保存一份加密文件，统一放在 narra/generated。原图仍保存在本站，首页精选和私密权限不变。
      </p>
      <form method="post" onSubmit={save} className="mt-5 grid gap-4">
        <AdminSwitch label="启用图床归档" checked={enabled}
          disabled={busy || (!saved.managedEnabled && !enabled)}
          hint={saved.managedEnabled
            ? "不补传历史图片，也不上传参考图、画布导入素材或视频。"
            : "可先保存地址和令牌。启用归档前，需要先开启受管理图片存储。"}
          onCheckedChange={(value) => {
            setEnabled(value);
            setClearToken(false);
            setFeedback(null);
          }} />
        <div className="grid min-w-0 gap-4 sm:grid-cols-2">
          <div className="min-w-0">
            <label htmlFor="imgbed-address" className="text-sm font-medium">图床地址</label>
            <input id="imgbed-address" className={inputClass} disabled={busy}
              value={address} placeholder="https://img.example.com" autoComplete="off"
              inputMode="url" autoCapitalize="none" spellCheck={false} maxLength={300}
              aria-describedby="imgbed-address-hint" required={enabled}
              onChange={(event) => {
                if (token.current) token.current.value = "";
                setAddress(event.target.value);
                setFeedback(null);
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
              onChange={() => setFeedback(null)} />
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
                if (token.current) token.current.value = "";
                setClearToken(event.target.checked);
                setFeedback(null);
              }} />
            清除已保存的令牌
          </label>
        )}
        {feedback && <Alert variant={feedback.error ? "error" : "success"}>{feedback.text}</Alert>}
        <div className="flex flex-wrap items-center gap-3">
          <button type="submit" disabled={busy} className="inline-flex min-h-11 items-center justify-center rounded-full bg-[#b54722] px-5 py-2 text-sm font-medium text-white transition hover:bg-[#983918] disabled:cursor-not-allowed disabled:opacity-50">
            {busy ? "保存中…" : "保存图床设置"}
          </button>
          {!saved.configured && <p className="text-xs leading-5 text-[var(--ink-soft)]">首次保存后将以此处设置为准，包括关闭归档。</p>}
        </div>
      </form>
    </section>
  );
}
