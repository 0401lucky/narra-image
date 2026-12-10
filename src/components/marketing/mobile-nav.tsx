"use client";

/* eslint-disable @next/next/no-img-element */

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { motion, AnimatePresence } from "motion/react";
import { MOTION_SPRING, MOTION_TRANSITION } from "@/lib/motion";
import {
  Menu,
  X,
  Home,
  Wand2,
  BookOpenText,
  Film,
  Image as ImageIcon,
  KeyRound,
  ShieldCheck,
  Coins,
  Sparkles,
  UserRound,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { LogoutButton } from "@/components/auth/logout-button";
import { CheckInButton } from "@/components/benefits/check-in-button";
import { PetToggle } from "@/components/pet/pet-toggle";
import { getThumbUrl } from "@/lib/image-url";
import { HomeMobileNav } from "./homepage/home-mobile-nav";
import type { HeaderVariant } from "./homepage/types";

type MobileNavProps = {
  currentUser: {
    id: string;
    credits: number;
    role: "user" | "admin";
    nickname?: string | null;
    avatarUrl?: string | null;
  } | null;
  variant?: HeaderVariant;
  links: { href: string; label: string }[];
  activeHref?: string;
  checkInSummary: {
    checkedInToday: boolean;
    checkInReward: number;
  } | null;
};

// 图标映射
const iconMap: Record<string, React.ComponentType<{ className?: string }>> = {
  "首页": Home,
  "创作台": Wand2,
  "提示词库": BookOpenText,
  "视频": Film,
  "作品": ImageIcon,
  "API": KeyRound,
  "API 密钥": KeyRound,
  "管理后台": ShieldCheck,
};

export function MobileNav({
  variant = "default",
  ...props
}: MobileNavProps) {
  return variant === "home" ? <HomeMobileNav {...props} /> : <DefaultMobileNav {...props} />;
}

function DefaultMobileNav({
  currentUser,
  links,
  activeHref,
  checkInSummary,
}: MobileNavProps) {
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const pathname = usePathname();

  // 当前激活的 href 以传入的 activeHref 优先，其次匹配当前路径名
  const currentActive = activeHref || pathname;
  const displayName = currentUser?.nickname || (currentUser ? currentUser.id.slice(0, 8) : "");

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(false);
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  const drawerContent = (
    <AnimatePresence>
      {open ? (
        <div className="fixed inset-0 z-[100] lg:hidden" data-default-nav-portal>
          {/* Backdrop Overlay */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={MOTION_TRANSITION.fade}
            onClick={() => setOpen(false)}
            className="fixed inset-0 bg-black/35 backdrop-blur-[4px]"
            aria-hidden="true"
          />

          {/* Slide-out Drawer Panel */}
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label="导航菜单"
            initial={{ x: "100%" }}
            animate={{ x: 0 }}
            exit={{ x: "100%" }}
            transition={MOTION_SPRING.panel}
            className="fixed right-0 top-0 bottom-0 z-10 flex h-[100dvh] w-76 max-w-[90vw] flex-col border-l border-[var(--line)] bg-[#f5efe6]/96 p-6 shadow-2xl backdrop-blur-2xl outline-none"
          >
            {/* Drawer Header */}
            <div className="flex items-center justify-between border-b border-[var(--line)]/60 pb-5">
              <div className="flex items-center gap-2">
                <span className="editorial-title text-lg font-semibold uppercase tracking-[0.2em] text-[#9b5a20]">
                  Narra
                </span>
                <span className="editorial-title text-xl font-semibold text-[#21170f]">
                  Image
                </span>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="rounded-full p-1.5 text-[var(--ink-soft)] transition-colors hover:bg-[#fffaf2]/80 hover:text-[var(--ink)] focus:outline-none focus:ring-1 focus:ring-[var(--accent)]"
                aria-label="关闭导航菜单"
              >
                <X className="size-5" aria-hidden />
              </button>
            </div>

            {/* Drawer Links Body */}
            <nav aria-label="移动端主导航" className="flex-1 space-y-2 overflow-y-auto pt-5">
              {links.map((link) => {
                const Icon = iconMap[link.label] || Sparkles;
                const isActive =
                  link.href === "/"
                    ? currentActive === "/"
                    : currentActive === link.href || currentActive.startsWith(`${link.href}/`);
                return (
                  <Link
                    key={link.href}
                    href={link.href}
                    prefetch={false}
                    aria-current={isActive ? "page" : undefined}
                    onClick={() => setOpen(false)}
                    className={cn(
                      "flex items-center justify-between rounded-2xl border border-transparent px-4 py-3 text-base font-medium outline-none transition duration-200",
                      isActive
                        ? "border-[var(--line)]/50 bg-[#fffaf2]/85 font-semibold text-[#21170f] shadow-sm ring-1 ring-[var(--line)]/30"
                        : "text-[var(--ink-soft)] hover:bg-[#fffaf2]/45 hover:text-[#21170f]",
                    )}
                  >
                    <span className="flex items-center gap-3">
                      <Icon
                        aria-hidden
                        className={cn("size-5", isActive ? "text-[var(--accent)]" : "text-[var(--ink-soft)]")}
                      />
                      {link.label}
                    </span>
                    {isActive ? <span aria-hidden className="text-xs text-[var(--accent)]">✦</span> : null}
                  </Link>
                );
              })}

              {currentUser ? (
                <Link
                  href="/settings"
                  prefetch={false}
                  aria-current={currentActive === "/settings" ? "page" : undefined}
                  onClick={() => setOpen(false)}
                  className={cn(
                    "flex items-center justify-between rounded-2xl border border-transparent px-4 py-3 text-base font-medium outline-none transition duration-200",
                    currentActive === "/settings"
                      ? "border-[var(--line)]/50 bg-[#fffaf2]/85 font-semibold text-[#21170f] shadow-sm ring-1 ring-[var(--line)]/30"
                      : "text-[var(--ink-soft)] hover:bg-[#fffaf2]/45 hover:text-[#21170f]",
                  )}
                >
                  <span className="flex items-center gap-3">
                    <UserRound
                      aria-hidden
                      className={cn(
                        "size-5",
                        currentActive === "/settings" ? "text-[var(--accent)]" : "text-[var(--ink-soft)]",
                      )}
                    />
                    个人中心
                  </span>
                  {currentActive === "/settings" ? (
                    <span aria-hidden className="text-xs text-[var(--accent)]">✦</span>
                  ) : null}
                </Link>
              ) : null}
            </nav>

            {/* Drawer User Card Footer */}
            {currentUser ? (
              <div className="mt-auto space-y-4 border-t border-[var(--line)]/60 pt-5">
                {/* User Profile Card */}
                <div className="rounded-2xl border border-[var(--line)]/80 bg-[#fffaf2]/70 p-4 shadow-sm">
                  <div className="flex items-center gap-3">
                    <Link
                      href="/settings"
                      prefetch={false}
                      onClick={() => setOpen(false)}
                      className="relative flex size-11 shrink-0 items-center justify-center overflow-hidden rounded-full border-2 border-white bg-[var(--surface-strong)] shadow-sm transition-colors hover:border-[var(--accent)]"
                    >
                      {currentUser.avatarUrl ? (
                        <img
                          src={getThumbUrl(currentUser.avatarUrl, 64)}
                          alt="头像"
                          className="size-full object-cover"
                        />
                      ) : (
                        <span className="text-sm font-semibold text-[var(--ink-soft)]">
                          {displayName[0]?.toUpperCase()}
                        </span>
                      )}
                    </Link>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold leading-tight text-[var(--ink)]">
                        {displayName}
                      </p>
                      <p className="mt-0.5 truncate text-xs text-[var(--ink-soft)]">
                        {currentUser.role === "admin" ? "管理员" : "创作者"}
                      </p>
                    </div>
                  </div>

                  <div className="mt-3.5 flex items-center justify-between border-t border-[var(--line)]/40 pt-3">
                    <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--ink-soft)]">
                      <Coins className="size-4 text-[var(--accent)]" aria-hidden />
                      <span>剩余积分</span>
                      <span className="ml-0.5 text-sm font-bold tabular-nums text-[var(--ink)]">
                        {currentUser.credits}
                      </span>
                    </div>
                    <PetToggle />
                  </div>

                  {checkInSummary ? (
                    <div className="mt-3 flex justify-center border-t border-[var(--line)]/40 pt-3">
                      <CheckInButton
                        checkedInToday={checkInSummary.checkedInToday}
                        rewardCredits={checkInSummary.checkInReward}
                        variant="compact"
                      />
                    </div>
                  ) : null}
                </div>

                {/* Actions Row */}
                <div className="flex items-center justify-between px-2">
                  <Link
                    href="/settings"
                    prefetch={false}
                    onClick={() => setOpen(false)}
                    className="text-xs font-semibold text-[var(--ink-soft)] hover:text-[var(--ink)] hover:underline"
                  >
                    进入个人中心
                  </Link>
                  <LogoutButton />
                </div>
              </div>
            ) : (
              <div className="mt-auto space-y-3 border-t border-[var(--line)]/60 pt-5">
                <Link
                  href="/login"
                  prefetch={false}
                  onClick={() => setOpen(false)}
                  className="flex w-full items-center justify-center rounded-2xl bg-[#21170f] py-3.5 text-sm font-semibold text-white shadow-md transition-all duration-200 hover:bg-[var(--accent)]"
                >
                  登录账号
                </Link>
                <Link
                  href="/register"
                  prefetch={false}
                  onClick={() => setOpen(false)}
                  className="flex w-full items-center justify-center rounded-2xl border border-[var(--line)] bg-[#fffaf2]/50 py-3.5 text-sm font-semibold text-[var(--ink)] transition-all duration-200 hover:bg-[#fffaf2]/90"
                >
                  注册新账号
                </Link>
              </div>
            )}
          </motion.div>
        </div>
      ) : null}
    </AnimatePresence>
  );

  return (
    <div className="flex shrink-0 items-center lg:hidden">
      {/* Hamburger Trigger Button */}
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex size-9 items-center justify-center rounded-full border border-[var(--line)] bg-[#faf7f2]/90 text-[var(--ink-soft)] shadow-[0_1px_2px_rgba(33,23,15,0.04)] transition hover:border-[var(--accent)]/60 hover:bg-[#fffdf9] hover:text-[var(--ink)] focus:outline-none"
        aria-label="打开导航菜单"
        aria-haspopup="dialog"
        aria-expanded={open}
      >
        <Menu className="size-5" aria-hidden />
      </button>

      {mounted ? createPortal(drawerContent, document.body) : null}
    </div>
  );
}
