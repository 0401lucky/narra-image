"use client";

/* eslint-disable @next/next/no-img-element */

import { useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { ChevronDown, KeyRound, LogOut, ShieldCheck, UserRound } from "lucide-react";

import { getThumbUrl } from "@/lib/image-url";
import { cn } from "@/lib/utils";
import type { HeaderUser } from "./homepage/types";

type UserAccountMenuProps = {
  currentUser: HeaderUser;
  activeHref?: string;
  className?: string;
};

function isRouteActive(href: string, currentPath: string): boolean {
  return currentPath === href || currentPath.startsWith(`${href}/`);
}

// 顶栏右上角用户头像下拉菜单：收纳个人中心、API 密钥、管理后台与退出登录
export function UserAccountMenu({
  currentUser,
  activeHref,
  className,
}: UserAccountMenuProps) {
  const router = useRouter();
  const pathname = usePathname();
  const currentPath = activeHref ?? pathname ?? "";
  const [open, setOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuId = useId();

  const displayName = currentUser.nickname || currentUser.id.slice(0, 8);
  const initial = (currentUser.nickname || currentUser.id)[0]?.toUpperCase() ?? "U";

  const menuLinks = [
    { href: "/settings", label: "个人中心", Icon: UserRound },
    { href: "/api-keys", label: "API 密钥", Icon: KeyRound },
    ...(currentUser.role === "admin"
      ? [{ href: "/admin", label: "管理后台", Icon: ShieldCheck }]
      : []),
  ];

  const isMenuRouteActive = menuLinks.some((item) => isRouteActive(item.href, currentPath));

  useEffect(() => {
    function handlePointerDown(event: MouseEvent) {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && open) {
        setOpen(false);
        triggerRef.current?.focus();
      }
    }

    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  async function handleLogout() {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      await fetch("/api/auth/logout", { method: "POST" });
      setOpen(false);
      router.refresh();
    } finally {
      setLoggingOut(false);
    }
  }

  return (
    <div ref={rootRef} className={cn("relative inline-flex shrink-0 items-center", className)}>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label="账号菜单"
        title={displayName}
        className={cn(
          "inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border bg-[#faf7f2]/90 pl-1 pr-2 shadow-[0_1px_2px_rgba(33,23,15,0.04)] transition hover:border-[var(--accent)]/60 hover:bg-[#fffdf9]",
          open || isMenuRouteActive
            ? "border-[var(--accent)]/65 ring-2 ring-[var(--accent)]/12"
            : "border-[var(--line)]",
        )}
      >
        <span className="flex size-7 shrink-0 items-center justify-center overflow-hidden rounded-full bg-[var(--surface-strong)] text-xs font-semibold text-[var(--ink-soft)]">
          {currentUser.avatarUrl ? (
            <img
              src={getThumbUrl(currentUser.avatarUrl, 64)}
              alt="头像"
              loading="lazy"
              decoding="async"
              className="size-full object-cover"
            />
          ) : (
            initial
          )}
        </span>
        <ChevronDown
          aria-hidden
          className={cn(
            "size-3.5 text-[var(--ink-soft)] transition-transform duration-200",
            open && "rotate-180 text-[var(--ink)]",
          )}
        />
      </button>

      {open ? (
        <div
          id={menuId}
          role="menu"
          aria-label="账号菜单"
          className="absolute right-0 top-full z-50 mt-2 w-56 rounded-2xl border border-[var(--line)] bg-[#fcf9f4] p-1.5 shadow-[0_18px_48px_-12px_rgba(33,23,15,0.18)]"
        >
          <div className="flex items-center gap-2.5 rounded-xl px-2.5 py-2.5">
            <span className="flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-full border border-[var(--line)] bg-[var(--surface-strong)] text-xs font-semibold text-[var(--ink-soft)]">
              {currentUser.avatarUrl ? (
                <img
                  src={getThumbUrl(currentUser.avatarUrl, 64)}
                  alt=""
                  aria-hidden
                  className="size-full object-cover"
                />
              ) : (
                initial
              )}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold leading-tight text-[var(--ink)]">
                {displayName}
              </p>
              <span
                className={cn(
                  "mt-1 inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-medium leading-none",
                  currentUser.role === "admin"
                    ? "bg-[var(--accent)]/12 text-[var(--accent)]"
                    : "bg-[var(--surface-strong)] text-[var(--ink-soft)]",
                )}
              >
                {currentUser.role === "admin" ? "管理员" : "创作者"}
              </span>
            </div>
          </div>

          <div className="my-1 h-px bg-[var(--line)]" role="separator" />

          <div className="space-y-0.5">
            {menuLinks.map(({ href, label, Icon }) => {
              const active = isRouteActive(href, currentPath);
              return (
                <Link
                  key={href}
                  href={href}
                  prefetch={false}
                  role="menuitem"
                  aria-current={active ? "page" : undefined}
                  onClick={() => setOpen(false)}
                  className={cn(
                    "flex items-center gap-2.5 rounded-xl px-2.5 py-2 text-[13px] font-medium transition-colors",
                    active
                      ? "bg-[var(--accent)]/10 font-semibold text-[var(--accent)]"
                      : "text-[var(--ink)] hover:bg-[var(--surface-strong)]/70",
                  )}
                >
                  <Icon
                    aria-hidden
                    className={cn(
                      "size-4 shrink-0",
                      active ? "text-[var(--accent)]" : "text-[var(--ink-soft)]",
                    )}
                    strokeWidth={1.8}
                  />
                  <span>{label}</span>
                </Link>
              );
            })}
          </div>

          <div className="my-1 h-px bg-[var(--line)]" role="separator" />

          <button
            type="button"
            role="menuitem"
            disabled={loggingOut}
            onClick={handleLogout}
            title="退出登录"
            className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-[13px] font-medium text-[var(--ink-soft)] transition-colors hover:bg-rose-500/8 hover:text-rose-700 disabled:opacity-60"
          >
            <LogOut aria-hidden className="size-4 shrink-0" strokeWidth={1.8} />
            <span>{loggingOut ? "退出中..." : "退出登录"}</span>
          </button>
        </div>
      ) : null}
    </div>
  );
}
