"use client";

import { useState, type FormEvent } from "react";
import {
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Link2,
  Loader2,
  LogOut,
  ShieldCheck,
  Sparkles,
} from "lucide-react";

import { Alert } from "@/components/ui/alert";
import { cn } from "@/lib/utils";
import type { SettingsQueryNotice } from "../types";
import { UnlinkOAuthModal } from "./unlink-oauth-modal";

type SecuritySectionProps = {
  email: string;
  hasPassword: boolean;
  linuxdoEnabled: boolean;
  oauthProvider: string | null;
  queryNotice: SettingsQueryNotice | null;
  onLogout: () => Promise<void>;
  onPasswordSaved: () => void;
  onUnlinkLinuxDo: () => Promise<{ ok: boolean; error?: string }>;
};

function evaluatePasswordStrength(password: string): {
  label: string;
  level: 0 | 1 | 2 | 3;
  barClass: string;
} {
  if (!password) return { barClass: "bg-transparent", label: "", level: 0 };
  let score = 0;
  if (password.length >= 8) score += 1;
  if (password.length >= 12) score += 1;
  if (/[A-Z]/.test(password) && /[a-z]/.test(password)) score += 1;
  if (/\d/.test(password)) score += 1;
  if (/[^A-Za-z0-9]/.test(password)) score += 1;

  if (password.length < 8 || score <= 2) {
    return { barClass: "bg-rose-400", label: "较弱", level: 1 };
  }
  if (score <= 3) {
    return { barClass: "bg-amber-400", label: "中等", level: 2 };
  }
  return { barClass: "bg-emerald-500", label: "较强", level: 3 };
}

export function SecuritySection({
  email,
  hasPassword,
  linuxdoEnabled,
  oauthProvider,
  queryNotice,
  onLogout,
  onPasswordSaved,
  onUnlinkLinuxDo,
}: SecuritySectionProps) {
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);
  const [passwordFeedback, setPasswordFeedback] = useState<{
    text: string;
    type: "success" | "error";
  } | null>(null);

  const [unlinkOpen, setUnlinkOpen] = useState(false);
  const [unlinking, setUnlinking] = useState(false);
  const [unlinkError, setUnlinkError] = useState<string | null>(null);
  const [loggingOut, setLoggingOut] = useState(false);

  const strength = evaluatePasswordStrength(newPassword);
  const confirmMismatch = confirmPassword.length > 0 && confirmPassword !== newPassword;

  async function handlePasswordSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPasswordFeedback(null);

    if (hasPassword && !currentPassword) {
      setPasswordFeedback({ text: "请输入当前密码", type: "error" });
      return;
    }
    if (newPassword.length < 8) {
      setPasswordFeedback({ text: "新密码至少需要 8 位字符", type: "error" });
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordFeedback({ text: "两次输入的新密码不一致", type: "error" });
      return;
    }

    setSavingPassword(true);
    try {
      const response = await fetch("/api/me/password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          confirmPassword,
          ...(hasPassword ? { currentPassword } : {}),
          newPassword,
        }),
      });
      const result = (await response.json().catch(() => ({}))) as {
        data?: { hasPassword: boolean; mode: "set" | "updated" };
        error?: string;
      };

      if (!response.ok || !result.data) {
        setPasswordFeedback({
          text: result.error || "保存密码失败，请稍后重试",
          type: "error",
        });
        return;
      }

      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      onPasswordSaved();
      setPasswordFeedback({
        text:
          result.data.mode === "set"
            ? "登录密码已设置，现在可以使用邮箱和密码登录，也可安全解绑第三方账号。"
            : "登录密码已更新。",
        type: "success",
      });
    } catch {
      setPasswordFeedback({ text: "保存密码时发生网络错误", type: "error" });
    } finally {
      setSavingPassword(false);
    }
  }

  async function handleConfirmUnlink() {
    setUnlinkError(null);
    setUnlinking(true);
    const result = await onUnlinkLinuxDo();
    setUnlinking(false);
    if (!result.ok) {
      setUnlinkError(result.error || "解绑失败，请稍后重试");
      return;
    }
    setUnlinkOpen(false);
  }

  async function handleLogoutClick() {
    setLoggingOut(true);
    try {
      await onLogout();
    } finally {
      setLoggingOut(false);
    }
  }

  return (
    <div className="grid gap-5">
      {queryNotice ? (
        <Alert variant={queryNotice.hint === "linked" ? "success" : "error"}>
          {queryNotice.message}
        </Alert>
      ) : null}

      {/* 登录密码管理 */}
      <div className="studio-card rounded-[1.8rem] p-6 md:p-7">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <span className="grid size-10 shrink-0 place-items-center rounded-2xl bg-[var(--accent)]/12 text-[var(--accent)]">
              <KeyRound className="size-5" aria-hidden />
            </span>
            <div>
              <h2 className="text-lg font-semibold text-[var(--ink)]">
                {hasPassword ? "修改登录密码" : "设置登录密码"}
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-[var(--ink-soft)]">
                {hasPassword
                  ? "定期更新密码可提升账号安全性，密码长度需至少 8 位。"
                  : "当前账号仅通过第三方授权登录。设置密码后可使用邮箱 + 密码登录，并解锁 LinuxDo 解绑功能。"}
              </p>
            </div>
          </div>

          <span
            className={cn(
              "inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-medium",
              hasPassword
                ? "border border-emerald-200 bg-emerald-50 text-emerald-700"
                : "border border-amber-200 bg-amber-50 text-amber-800",
            )}
          >
            {hasPassword ? (
              <>
                <CheckCircle2 className="size-3.5" aria-hidden />
                已设置密码
              </>
            ) : (
              "未设置密码"
            )}
          </span>
        </div>

        <form onSubmit={(event) => void handlePasswordSubmit(event)} className="mt-6 grid gap-4">
          {hasPassword ? (
            <div>
              <label
                htmlFor="current-password"
                className="mb-1.5 block text-sm font-medium text-[var(--ink)]"
              >
                当前密码
              </label>
              <div className="relative">
                <input
                  id="current-password"
                  type={showCurrent ? "text" : "password"}
                  autoComplete="current-password"
                  value={currentPassword}
                  onChange={(event) => {
                    setCurrentPassword(event.target.value);
                    if (passwordFeedback) setPasswordFeedback(null);
                  }}
                  placeholder="请输入当前登录密码"
                  className="w-full rounded-xl border border-[var(--line)] bg-[var(--surface)]/65 py-3 pr-11 pl-4 text-sm text-[var(--ink)] outline-none transition placeholder:text-[var(--ink-soft)]/55 focus:border-[var(--accent)] focus:bg-white/90 focus:ring-2 focus:ring-[var(--accent)]/20"
                />
                <button
                  type="button"
                  onClick={() => setShowCurrent((prev) => !prev)}
                  aria-label={showCurrent ? "隐藏当前密码" : "显示当前密码"}
                  className="absolute top-1/2 right-3 -translate-y-1/2 rounded-lg p-1 text-[var(--ink-soft)] transition hover:text-[var(--ink)]"
                >
                  {showCurrent ? <EyeOff className="size-4" aria-hidden /> : <Eye className="size-4" aria-hidden />}
                </button>
              </div>
            </div>
          ) : null}

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label
                htmlFor="new-password"
                className="mb-1.5 block text-sm font-medium text-[var(--ink)]"
              >
                新密码
              </label>
              <div className="relative">
                <input
                  id="new-password"
                  type={showNew ? "text" : "password"}
                  autoComplete="new-password"
                  value={newPassword}
                  onChange={(event) => {
                    setNewPassword(event.target.value);
                    if (passwordFeedback) setPasswordFeedback(null);
                  }}
                  placeholder="至少 8 位字符"
                  className="w-full rounded-xl border border-[var(--line)] bg-[var(--surface)]/65 py-3 pr-11 pl-4 text-sm text-[var(--ink)] outline-none transition placeholder:text-[var(--ink-soft)]/55 focus:border-[var(--accent)] focus:bg-white/90 focus:ring-2 focus:ring-[var(--accent)]/20"
                />
                <button
                  type="button"
                  onClick={() => setShowNew((prev) => !prev)}
                  aria-label={showNew ? "隐藏新密码" : "显示新密码"}
                  className="absolute top-1/2 right-3 -translate-y-1/2 rounded-lg p-1 text-[var(--ink-soft)] transition hover:text-[var(--ink)]"
                >
                  {showNew ? <EyeOff className="size-4" aria-hidden /> : <Eye className="size-4" aria-hidden />}
                </button>
              </div>

              {newPassword ? (
                <div className="mt-2 flex items-center gap-2">
                  <div className="grid flex-1 grid-cols-3 gap-1.5">
                    {[1, 2, 3].map((segment) => (
                      <span
                        key={segment}
                        className={cn(
                          "h-1 rounded-full transition-colors",
                          strength.level >= segment ? strength.barClass : "bg-[var(--line)]",
                        )}
                      />
                    ))}
                  </div>
                  <span className="text-[11px] font-medium text-[var(--ink-soft)]">
                    强度：{strength.label}
                  </span>
                </div>
              ) : null}
            </div>

            <div>
              <label
                htmlFor="confirm-password"
                className="mb-1.5 block text-sm font-medium text-[var(--ink)]"
              >
                确认新密码
              </label>
              <input
                id="confirm-password"
                type={showNew ? "text" : "password"}
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(event) => {
                  setConfirmPassword(event.target.value);
                  if (passwordFeedback) setPasswordFeedback(null);
                }}
                placeholder="再次输入新密码"
                aria-invalid={confirmMismatch}
                className={cn(
                  "w-full rounded-xl border bg-[var(--surface)]/65 px-4 py-3 text-sm text-[var(--ink)] outline-none transition placeholder:text-[var(--ink-soft)]/55 focus:bg-white/90 focus:ring-2",
                  confirmMismatch
                    ? "border-rose-300 focus:border-rose-400 focus:ring-rose-200"
                    : "border-[var(--line)] focus:border-[var(--accent)] focus:ring-[var(--accent)]/20",
                )}
              />
              {confirmMismatch ? (
                <p className="mt-1.5 text-xs text-rose-600">两次输入的密码不一致</p>
              ) : null}
            </div>
          </div>

          {passwordFeedback ? (
            <Alert
              variant={passwordFeedback.type === "success" ? "success" : "error"}
              onDismiss={() => setPasswordFeedback(null)}
            >
              {passwordFeedback.text}
            </Alert>
          ) : null}

          <div className="pt-1">
            <button
              type="submit"
              disabled={savingPassword || !newPassword || !confirmPassword || confirmMismatch}
              className="inline-flex cursor-pointer items-center gap-2 rounded-full bg-[var(--ink)] px-6 py-2.5 text-sm font-semibold text-white shadow-md transition hover:-translate-y-0.5 hover:bg-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:translate-y-0"
            >
              {savingPassword ? (
                <Loader2 className="size-4 animate-spin" aria-hidden />
              ) : (
                <ShieldCheck className="size-4" aria-hidden />
              )}
              {hasPassword ? "更新密码" : "保存登录密码"}
            </button>
          </div>
        </form>
      </div>

      {/* 第三方账号绑定 + 当前会话 */}
      <div className="grid gap-5 md:grid-cols-2">
        <div className="studio-card rounded-[1.8rem] p-6">
          <div className="flex items-center gap-2.5">
            <span className="grid size-9 place-items-center rounded-xl bg-[var(--accent)]/12 text-[var(--accent)]">
              <Link2 className="size-4.5" aria-hidden />
            </span>
            <div>
              <h3 className="text-base font-semibold text-[var(--ink)]">第三方账号绑定</h3>
              <p className="text-xs text-[var(--ink-soft)]">绑定后可一键授权登录本账号</p>
            </div>
          </div>

          {oauthProvider === "linuxdo" ? (
            <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--line)] bg-white/65 px-4 py-3.5">
              <div>
                <div className="flex items-center gap-2">
                  <p className="text-sm font-semibold text-[var(--ink)]">LinuxDo</p>
                  <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700">
                    已绑定
                  </span>
                </div>
                <p className="mt-1 text-xs text-[var(--ink-soft)]">
                  {hasPassword
                    ? "支持通过 LinuxDo 或邮箱密码登录"
                    : "请先在上方设置登录密码，设置完成后即可安全解绑"}
                </p>
              </div>

              {hasPassword ? (
                <button
                  type="button"
                  onClick={() => {
                    setUnlinkError(null);
                    setUnlinkOpen(true);
                  }}
                  className="cursor-pointer rounded-full border border-rose-200 bg-white px-3.5 py-1.5 text-xs font-medium text-rose-600 transition hover:bg-rose-50"
                >
                  解绑
                </button>
              ) : null}
            </div>
          ) : linuxdoEnabled ? (
            <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--line)] bg-white/65 px-4 py-3.5">
              <div>
                <p className="text-sm font-semibold text-[var(--ink)]">LinuxDo</p>
                <p className="mt-0.5 text-xs text-[var(--ink-soft)]">尚未绑定第三方社区账号</p>
              </div>
              <a
                href="/api/auth/oauth/linuxdo"
                className="inline-flex items-center gap-1.5 rounded-full bg-[var(--ink)] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[var(--accent)]"
              >
                <Sparkles className="size-3.5" aria-hidden />
                绑定 LinuxDo
              </a>
            </div>
          ) : (
            <p className="mt-5 rounded-2xl border border-dashed border-[var(--line)] px-4 py-4 text-xs text-[var(--ink-soft)]">
              站点管理员暂未启用第三方 OAuth 登录。
            </p>
          )}
        </div>

        {/* 会话退出 */}
        <div className="studio-card flex flex-col justify-between rounded-[1.8rem] p-6">
          <div>
            <h3 className="text-base font-semibold text-[var(--ink)]">登录会话</h3>
            <p className="mt-1.5 text-xs leading-relaxed text-[var(--ink-soft)]">
              当前已登录账号 <span className="font-medium text-[var(--ink)]">{email}</span>。在公共设备使用完毕后建议及时退出登录。
            </p>
          </div>

          <div className="mt-5 flex items-center justify-between gap-3 rounded-2xl border border-[var(--line)] bg-white/65 px-4 py-3.5">
            <div className="text-xs text-[var(--ink-soft)]">
              退出后将清除本机登录态，不会丢失任何云端作品。
            </div>
            <button
              type="button"
              disabled={loggingOut}
              onClick={() => void handleLogoutClick()}
              className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-full border border-rose-200 bg-white px-4 py-2 text-xs font-semibold text-rose-600 transition hover:bg-rose-50 disabled:opacity-60"
            >
              {loggingOut ? (
                <Loader2 className="size-3.5 animate-spin" aria-hidden />
              ) : (
                <LogOut className="size-3.5" aria-hidden />
              )}
              退出登录
            </button>
          </div>
        </div>
      </div>

      <UnlinkOAuthModal
        open={unlinkOpen}
        providerLabel="LinuxDo"
        unlinking={unlinking}
        error={unlinkError}
        onCancel={() => setUnlinkOpen(false)}
        onConfirm={() => void handleConfirmUnlink()}
      />
    </div>
  );
}
