"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, Sparkles } from "lucide-react";

import { postLoginHref, readRemixWorkId } from "@/lib/remix-intent";

import {
  TurnstileWidget,
  type TurnstileWidgetHandle,
} from "@/components/auth/turnstile-widget";

type OAuthProvider = {
  type: string;
  displayName: string;
};

export type AuthFormTurnstile = {
  isEnabled: boolean;
  siteKey: string | null;
  protectLogin: boolean;
  protectRegister: boolean;
};

type AuthFormProps = {
  initialInviteCode?: string;
  remixWorkId?: string | null;
  mode: "login" | "register";
  oauthError?: string | null;
  oauthProviders?: OAuthProvider[];
  turnstile?: AuthFormTurnstile | null;
};

export function AuthForm({
  mode,
  initialInviteCode = "",
  remixWorkId = null,
  oauthProviders = [],
  oauthError = null,
  turnstile = null,
}: AuthFormProps) {
  const router = useRouter();
  const remixId = mode === "login" ? readRemixWorkId(remixWorkId) : null;
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(oauthError);
  const [inviteCode, setInviteCode] = useState(initialInviteCode);
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const turnstileRef = useRef<TurnstileWidgetHandle>(null);

  const requireTurnstile =
    Boolean(turnstile?.isEnabled && turnstile?.siteKey) &&
    (mode === "login" ? !!turnstile?.protectLogin : !!turnstile?.protectRegister);

  async function handleSubmit(formData: FormData) {
    setError(null);

    if (requireTurnstile && !turnstileToken) {
      setError("请先完成人机验证");
      return;
    }

    const payload =
      mode === "register"
        ? {
            email: String(formData.get("email") || ""),
            inviteCode: String(formData.get("inviteCode") || ""),
            password: String(formData.get("password") || ""),
            ...(turnstileToken ? { turnstileToken } : {}),
          }
        : {
            email: String(formData.get("email") || ""),
            password: String(formData.get("password") || ""),
            ...(turnstileToken ? { turnstileToken } : {}),
          };

    const response = await fetch(
      mode === "register" ? "/api/auth/register" : "/api/auth/login",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
      },
    );

    const result = (await response.json()) as {
      data?: {
        user?: {
          role: "user" | "admin";
        };
      };
      error?: string;
    };

    if (!response.ok) {
      setError(result.error || "请求失败，请稍后再试");
      // token 一次性，失败后要重置
      if (requireTurnstile) {
        setTurnstileToken(null);
        turnstileRef.current?.reset();
      }
      return;
    }

    startTransition(() => {
      router.push(postLoginHref(result.data?.user?.role, remixId));
      router.refresh();
    });
  }

  function buildOAuthHref(providerType: string) {
    const trimmed = inviteCode.trim();
    const query = new URLSearchParams();
    if (trimmed) query.set("inviteCode", trimmed);
    if (remixId) query.set("remix", remixId);
    return `/api/auth/oauth/${providerType}${query.size ? `?${query}` : ""}`;
  }

  const hasOAuth = oauthProviders.length > 0;

  return (
    <div className="grid gap-5">
      <form action={handleSubmit} className="grid gap-4">
        <div className="grid gap-2">
          <label htmlFor="auth-email" className="text-xs font-medium uppercase tracking-[0.2em] text-[var(--ink-soft)]">
            邮箱
          </label>
          <input
            id="auth-email"
            name="email"
            type="email"
            autoComplete={mode === "register" ? "email" : "username"}
            required
            placeholder="you@example.com"
            className="auth-input"
          />
        </div>

        {mode === "register" ? (
          <div className="grid gap-2">
            <label htmlFor="auth-invite" className="text-xs font-medium uppercase tracking-[0.2em] text-[var(--ink-soft)]">
              邀请码
            </label>
            <input
              id="auth-invite"
              name="inviteCode"
              value={inviteCode}
              onChange={(event) => setInviteCode(event.target.value)}
              placeholder="请输入邀请码"
              className="auth-input uppercase"
            />
          </div>
        ) : null}

        <div className="grid gap-2">
          <label htmlFor="auth-password" className="text-xs font-medium uppercase tracking-[0.2em] text-[var(--ink-soft)]">
            密码
          </label>
          <input
            id="auth-password"
            name="password"
            type="password"
            autoComplete={mode === "register" ? "new-password" : "current-password"}
            required
            placeholder="至少 8 位"
            className="auth-input"
          />
        </div>

        {requireTurnstile && turnstile?.siteKey ? (
          <div className="flex justify-center">
            <TurnstileWidget
              ref={turnstileRef}
              siteKey={turnstile.siteKey}
              onVerify={(token) => setTurnstileToken(token)}
              onExpire={() => setTurnstileToken(null)}
              onError={() => setTurnstileToken(null)}
            />
          </div>
        ) : null}

        {error ? (
          <div
            role="alert"
            className="rounded-2xl border border-rose-200/80 bg-rose-50/80 px-4 py-3 text-sm text-rose-600 backdrop-blur"
          >
            {error}
          </div>
        ) : null}

        <button
          type="submit"
          disabled={isPending || (requireTurnstile && !turnstileToken)}
          className="auth-submit-btn mt-2"
        >
          <span className="flex items-center justify-center gap-2">
            {isPending
              ? "处理中..."
              : mode === "register"
                ? "注册并进入创作台"
                : "登录进入创作台"}
            {!isPending ? <ArrowRight className="size-4" /> : null}
          </span>
        </button>
      </form>

      {hasOAuth ? (
        <>
          <div className="flex items-center gap-3 px-1 py-2 text-[11px] uppercase tracking-[0.28em] text-[var(--ink-soft)]/80">
            <span className="h-px flex-1 bg-[var(--line)]" />
            或使用第三方登录
            <span className="h-px flex-1 bg-[var(--line)]" />
          </div>

          <div className="grid gap-3">
            {oauthProviders.map((provider) => (
              <a
                key={provider.type}
                href={buildOAuthHref(provider.type)}
                className="auth-oauth-btn"
              >
                <Sparkles className="size-4 text-[var(--accent)]" />
                <span>使用 {provider.displayName} 登录</span>
              </a>
            ))}

            {mode === "register" ? (
              <p className="text-[11px] leading-5 text-[var(--ink-soft)]/80">
                新用户使用 {oauthProviders[0]?.displayName ?? "第三方账号"} 注册需先填写上方邀请码；
                已绑定账号可直接登录，无需邀请码。
              </p>
            ) : (
              <details className="auth-collapse">
                <summary>
                  <span>需要邀请码？首次第三方登录请填写</span>
                </summary>
                <input
                  value={inviteCode}
                  onChange={(event) => setInviteCode(event.target.value)}
                  placeholder="请输入邀请码"
                  className="auth-input mt-3 w-full uppercase"
                />
                <p className="mt-2 text-[11px] leading-5 text-[var(--ink-soft)]/80">
                  老用户登录可留空；首次绑定第三方账号时邀请码用于消耗名额。
                </p>
              </details>
            )}
          </div>
        </>
      ) : null}
    </div>
  );
}
