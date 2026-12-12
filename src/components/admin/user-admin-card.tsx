"use client";

import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

export type AdminUserCardData = {
  adminAccessVersion?: number;
  adminPermissions?: readonly string[];
  isSuperAdmin: boolean;
  banned: boolean;
  bannedAt: string | null;
  createdAt: string;
  credits: number;
  email: string;
  generationCount: number;
  id: string;
  nickname: string | null;
  oauthProvider?: string | null;
  role: "admin" | "user";
};

type UserAdminCardProps = {
  actions: ReactNode;
  adjustment: ReactNode;
  isCurrentAdmin: boolean;
  user: AdminUserCardData;
};

export function UserAdminCard({
  actions,
  adjustment,
  isCurrentAdmin,
  user,
}: UserAdminCardProps) {
  return (
    <article className="studio-card grid min-w-0 gap-4 p-5 sm:grid-cols-2 xl:grid-cols-[minmax(0,1fr)_auto_auto_auto_auto] xl:items-center">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-1.5">
          <span
            className={cn(
              "rounded-full px-2.5 py-0.5 text-[11px] font-semibold",
              user.role === "admin"
                ? "bg-amber-100 text-amber-800"
                : "border border-[var(--line)] bg-[#f8f4ec] text-[var(--ink-soft)]",
            )}
          >
            {user.isSuperAdmin ? "最高管理员" : user.role === "admin" ? "管理员" : "普通用户"}
          </span>
          {user.oauthProvider ? (
            <span className="rounded-full bg-sky-50 px-2 py-0.5 text-[11px] font-medium text-sky-700">
              {user.oauthProvider === "linuxdo" ? "LinuxDo" : user.oauthProvider}
            </span>
          ) : null}
          {user.banned ? (
            <span className="rounded-full bg-rose-100 px-2.5 py-0.5 text-[11px] font-semibold text-rose-700">
              已封禁
            </span>
          ) : null}
          {isCurrentAdmin ? (
            <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-medium text-emerald-700">
              当前登录
            </span>
          ) : null}
        </div>

        <div className="mt-2 flex items-center gap-2">
          <h2 className="truncate text-base font-semibold text-[var(--ink)]">
            {user.nickname?.trim() || user.email}
          </h2>
        </div>
        {user.nickname?.trim() ? (
          <p className="mt-0.5 truncate font-mono text-xs text-[var(--ink-soft)]">
            {user.email}
          </p>
        ) : null}
        <p className="mt-1 text-xs text-[var(--ink-soft)]">
          注册于 {new Date(user.createdAt).toLocaleString("zh-CN")}
          {user.bannedAt
            ? ` · 封禁于 ${new Date(user.bannedAt).toLocaleString("zh-CN")}`
            : null}
        </p>
      </div>

      <div>
        <div className="text-xs text-[var(--ink-soft)]">当前积分</div>
        <div className="mt-1 font-mono text-2xl font-semibold tabular-nums text-[var(--admin-ink-credit)]">
          {user.credits.toLocaleString("zh-CN")}
        </div>
      </div>

      <div>
        <div className="text-xs text-[var(--ink-soft)]">生成任务</div>
        <div className="mt-1 font-mono text-2xl font-semibold tabular-nums text-[var(--ink)]">
          {user.generationCount.toLocaleString("zh-CN")}
        </div>
      </div>

      <div>{adjustment}</div>
      {actions}
    </article>
  );
}
