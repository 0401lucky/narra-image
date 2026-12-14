import Link from "next/link";

import { getCheckInSummary } from "@/lib/benefits/config";
import { cn } from "@/lib/utils";
import { DesktopNavLinks } from "@/components/marketing/desktop-nav-links";
import { HeaderCreditsPill } from "@/components/marketing/header-credits-pill";
import { HeaderShell } from "@/components/marketing/header-shell";
import { MobileNav } from "@/components/marketing/mobile-nav";
import { UserAccountMenu } from "@/components/marketing/user-account-menu";
import { PetToggle } from "@/components/pet/pet-toggle";
import { HomeHeader } from "./homepage/home-header";
import type { HeaderLink, HeaderVariant } from "./homepage/types";

type SiteHeaderProps = {
  currentUser: {
    id: string;
    credits: number;
    role: "user" | "admin";
    nickname?: string | null;
    avatarUrl?: string | null;
  } | null;
  activeHref?: string;
  className?: string;
  showCheckIn?: boolean;
  variant?: HeaderVariant;
};

const PRIMARY_NAV_LINKS: readonly HeaderLink[] = [
  { href: "/", label: "首页" },
  { href: "/create", label: "创作台" },
  { href: "/prompts", label: "提示词库" },
  { href: "/video", label: "视频" },
  { href: "/works", label: "作品" },
];

export async function SiteHeader({
  activeHref,
  currentUser,
  className,
  showCheckIn = true,
  variant = "default",
}: SiteHeaderProps) {
  const drawerLinks: HeaderLink[] = [
    ...PRIMARY_NAV_LINKS,
    ...(currentUser ? [{ href: "/api-keys", label: "API 密钥" }] : []),
    ...(currentUser?.role === "admin"
      ? [{ href: "/admin", label: "管理后台" }]
      : []),
  ];

  const checkInSummary =
    currentUser && showCheckIn ? await getCheckInSummary(currentUser.id) : null;

  if (variant === "home") {
    return (
      <HeaderShell variant="home">
        <HomeHeader
          currentUser={currentUser}
          links={PRIMARY_NAV_LINKS}
          drawerLinks={drawerLinks}
          activeHref={activeHref}
          className={className}
          checkInSummary={checkInSummary}
        />
      </HeaderShell>
    );
  }

  return (
    <HeaderShell>
      <header
        className={cn(
          "mx-auto w-full max-w-[104rem] px-3 py-3 min-[420px]:px-4 sm:px-6 md:px-10",
          className,
        )}
      >
        <div className="flex min-h-10 items-center justify-between gap-2 sm:gap-3 lg:grid lg:grid-cols-[1fr_auto_1fr] lg:gap-4">
          <div className="flex min-w-0 items-center gap-2 lg:justify-self-start">
            <Link
              href="/"
              prefetch={false}
              className="flex min-w-0 items-baseline gap-2 whitespace-nowrap"
            >
              <span className="editorial-title shrink-0 text-base font-semibold uppercase tracking-[0.14em] text-[#9b5a20] min-[420px]:text-xl min-[420px]:tracking-[0.22em] sm:text-2xl">
                Narra
              </span>
              <span className="editorial-title truncate text-xl font-semibold text-[#21170f] max-[420px]:sr-only sm:text-2xl">
                Image
              </span>
            </Link>
            <a
              href="https://github.com/0401lucky/narra-image"
              target="_blank"
              rel="noopener noreferrer"
              aria-label="GitHub 仓库"
              title="GitHub 仓库"
              className="hidden size-8 shrink-0 items-center justify-center rounded-full text-[var(--ink-soft)]/80 transition hover:bg-[#21170f]/[0.05] hover:text-[var(--ink)] sm:flex"
            >
              <svg
                viewBox="0 0 16 16"
                fill="currentColor"
                aria-hidden="true"
                className="size-4"
              >
                <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z" />
              </svg>
            </a>
          </div>

          <div className="hidden lg:flex lg:justify-self-center">
            <DesktopNavLinks activeHref={activeHref} links={[...PRIMARY_NAV_LINKS]} />
          </div>

          <div className="ml-auto flex min-w-0 shrink-0 items-center justify-end gap-1.5 min-[420px]:gap-2 lg:ml-0 lg:justify-self-end">
            {currentUser ? (
              <>
                <HeaderCreditsPill
                  credits={currentUser.credits}
                  checkInSummary={checkInSummary}
                  className="max-[420px]:px-2"
                />
                <span className="hidden shrink-0 lg:inline-flex">
                  <PetToggle variant="compact" />
                </span>
                <UserAccountMenu currentUser={currentUser} activeHref={activeHref} />
              </>
            ) : (
              <Link
                href="/login"
                prefetch={false}
                className="inline-flex h-9 shrink-0 items-center justify-center whitespace-nowrap rounded-full bg-[#21170f] px-4 text-[13px] font-medium text-[#faf8f4] shadow-[0_10px_24px_rgba(33,23,15,0.18)] transition hover:bg-[var(--accent)] sm:px-5"
              >
                登录开启
              </Link>
            )}

            {/* 移动端汉堡包菜单抽屉 */}
            <MobileNav
              currentUser={currentUser}
              links={drawerLinks}
              activeHref={activeHref}
              checkInSummary={checkInSummary}
            />
          </div>
        </div>
      </header>
    </HeaderShell>
  );
}
