"use client";

/* eslint-disable @next/next/no-img-element */

import {
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import { AnimatePresence, motion, useIsPresent } from "motion/react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { ChevronDown, KeyRound, LogOut, ShieldCheck, UserRound } from "lucide-react";

import { getThumbUrl } from "@/lib/image-url";
import { MOTION_TRANSITION } from "@/lib/motion";
import { cn } from "@/lib/utils";
import { HOME_MEDIA } from "./homepage/constants";
import { HomeMotionContext } from "./homepage/motion-context";
import type { HeaderUser } from "./homepage/types";

type UserAccountMenuProps = {
  currentUser: HeaderUser;
  activeHref?: string;
  className?: string;
};

function isRouteActive(href: string, currentPath: string): boolean {
  return currentPath === href || currentPath.startsWith(`${href}/`);
}

function subscribeToMotionPreference(notify: () => void) {
  const query = window.matchMedia?.(HOME_MEDIA.reduced);
  query?.addEventListener("change", notify);
  return () => query?.removeEventListener("change", notify);
}

type AccountPopoverProps = {
  children: ReactNode;
  id: string;
  instant: boolean;
};

const folded = { opacity: 0, scale: 0.98, y: -5 };
const expanded = { opacity: 1, scale: 1, y: 0 };

function AccountPopover({ children, id, instant }: AccountPopoverProps) {
  // 退场时只保留一份视觉残影，不拦截新操作，也不保留可聚焦的旧链接。
  const present = useIsPresent();
  return (
    <motion.div
      id={id}
      role="menu"
      aria-label="账号菜单"
      aria-hidden={!present}
      inert={!present}
      initial={instant ? false : folded}
      animate={expanded}
      transition={instant ? { duration: 0 } : MOTION_TRANSITION.enter}
      exit={instant ? { opacity: 0, transition: { duration: 0 } } : { ...folded, transition: MOTION_TRANSITION.exit }}
      className={cn(
        "absolute right-0 top-full z-50 mt-2 max-h-[calc(100dvh-5rem-env(safe-area-inset-bottom,0px))] w-56 max-w-[calc(100vw-5rem)] origin-top-right overflow-y-auto overscroll-contain rounded-2xl border border-[var(--line)] bg-[#fcf9f4] p-1.5 shadow-[0_18px_48px_-12px_rgba(33,23,15,0.18)]",
        !present && "pointer-events-none",
      )}
    >
      {children}
    </motion.div>
  );
}

function menuItems(root: HTMLElement | null) {
  return Array.from(root?.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)') ?? []);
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
  const initialFocus = useRef<number | null>(null);
  const menuId = useId();
  const home = useContext(HomeMotionContext);
  const reduced = useSyncExternalStore(
    subscribeToMotionPreference,
    () => window.matchMedia?.(HOME_MEDIA.reduced).matches ?? false,
    () => false,
  );
  const instant = reduced || home.reducedMotion || home.paused || !home.pageVisible;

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

  useLayoutEffect(() => {
    if (open && initialFocus.current !== null) {
      menuItems(rootRef.current).at(initialFocus.current)?.focus();
      initialFocus.current = null;
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function handleOutside(event: Event) {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus({ preventScroll: true });
      }
    }

    document.addEventListener("pointerdown", handleOutside);
    document.addEventListener("focusin", handleOutside);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handleOutside);
      document.removeEventListener("focusin", handleOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  function navigate(event: ReactKeyboardEvent<HTMLDivElement>) {
    const { key } = event;
    if (key === "Tab" && open) {
      // 反向离开菜单项先回到触发按钮；再次 Shift+Tab 走正常顺序。
      if (event.shiftKey && event.target !== triggerRef.current) {
        event.preventDefault();
        triggerRef.current?.focus({ preventScroll: true });
      }
      setOpen(false);
      return;
    }
    if (key === " " && open && event.target instanceof HTMLAnchorElement) {
      event.preventDefault();
      event.target.click();
      return;
    }
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(key)) return;
    if (!open && (key === "Home" || key === "End")) return;
    event.preventDefault();
    if (!open) {
      initialFocus.current = key === "ArrowUp" ? -1 : 0;
      setOpen(true);
      return;
    }
    const items = menuItems(rootRef.current);
    const index = items.indexOf(event.target as HTMLElement);
    if (key === "Home") items.at(0)?.focus();
    else if (key === "End") items.at(-1)?.focus();
    else if (key === "ArrowUp") items.at(index <= 0 ? -1 : index - 1)?.focus();
    else items.at(index + 1 === items.length ? 0 : index + 1)?.focus();
  }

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
    <div ref={rootRef} onKeyDown={navigate} className={cn("relative inline-flex shrink-0 items-center", className)}>
      <button
        ref={triggerRef}
        type="button"
        onClick={(event) => {
          initialFocus.current = !open && event.detail === 0 ? 0 : null;
          setOpen((prev) => !prev);
        }}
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
        <motion.span
          aria-hidden
          initial={false}
          animate={{ rotate: open ? 180 : 0 }}
          transition={instant ? { duration: 0 } : open ? MOTION_TRANSITION.enter : MOTION_TRANSITION.exit}
          className={cn(
            "text-[var(--ink-soft)]",
            open && "text-[var(--ink)]",
          )}
        >
          <ChevronDown className="size-3.5" />
        </motion.span>
      </button>

      <AnimatePresence initial={false}>
        {open ? (
          <AccountPopover key={menuId} id={menuId} instant={instant}>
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
                    tabIndex={-1}
                    aria-current={active ? "page" : undefined}
                    onClick={() => setOpen(false)}
                    className={cn(
                      "flex min-h-11 items-center gap-2.5 rounded-xl px-2.5 py-2 text-[13px] font-medium transition-colors lg:min-h-0",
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
              tabIndex={-1}
              disabled={loggingOut}
              onClick={handleLogout}
              title="退出登录"
              className="flex min-h-11 w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-[13px] font-medium text-[var(--ink-soft)] transition-colors hover:bg-rose-500/8 hover:text-rose-700 disabled:opacity-60 lg:min-h-0"
            >
              <LogOut aria-hidden className="size-4 shrink-0" strokeWidth={1.8} />
              <span>{loggingOut ? "退出中..." : "退出登录"}</span>
            </button>
          </AccountPopover>
        ) : null}
      </AnimatePresence>
    </div>
  );
}
