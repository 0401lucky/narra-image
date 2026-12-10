"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { motion } from "motion/react";
import { MOTION_SPRING } from "@/lib/motion";

import { cn } from "@/lib/utils";

type DesktopNavLink = {
  href: string;
  label: string;
};

type DesktopNavLinksProps = {
  activeHref?: string;
  links: DesktopNavLink[];
};

function isLinkActive(href: string, currentPath: string): boolean {
  if (href === "/") return currentPath === "/";
  return currentPath === href || currentPath.startsWith(`${href}/`);
}

// 方案 A：极简杂志风无框文字导航，当前路由以暖赤陶色细线标示
export function DesktopNavLinks({ activeHref, links }: DesktopNavLinksProps) {
  const pathname = usePathname();
  const currentPath = activeHref ?? pathname;

  return (
    <nav
      aria-label="主导航"
      className="hidden shrink-0 items-center gap-1 lg:flex xl:gap-1.5"
    >
      {links.map((link) => {
        const isActive = isLinkActive(link.href, currentPath);
        return (
          <Link
            key={link.href}
            href={link.href}
            prefetch={false}
            aria-current={isActive ? "page" : undefined}
            className={cn(
              "relative inline-flex h-9 items-center whitespace-nowrap rounded-full px-3.5 text-[13.5px] tracking-[0.01em] transition-colors xl:px-4",
              isActive
                ? "font-semibold text-[var(--ink)]"
                : "font-medium text-[var(--ink-soft)] hover:bg-[#21170f]/[0.045] hover:text-[var(--ink)]",
            )}
          >
            <span>{link.label}</span>
            {isActive ? (
              <motion.span
                layoutId="site-nav-underline"
                aria-hidden="true"
                transition={MOTION_SPRING.snappy}
                className="absolute inset-x-3.5 bottom-1 h-[2px] rounded-full bg-[var(--accent)] xl:inset-x-4"
              />
            ) : null}
          </Link>
        );
      })}
    </nav>
  );
}
