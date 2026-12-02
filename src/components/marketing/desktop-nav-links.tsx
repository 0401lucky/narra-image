"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { motion } from "motion/react";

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

export function DesktopNavLinks({ activeHref, links }: DesktopNavLinksProps) {
  const pathname = usePathname();
  const currentPath = activeHref ?? pathname;

  return (
    <nav
      aria-label="主导航"
      className="hidden shrink-0 items-center gap-0.5 rounded-full border border-[var(--line)] bg-[#eee5d8]/75 p-1 shadow-[inset_0_1px_0_rgba(255,255,255,0.8)] lg:flex xl:gap-1"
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
              "relative whitespace-nowrap rounded-full px-3 py-2 text-sm font-medium transition-colors xl:px-4 2xl:px-5",
              isActive
                ? "text-[#21170f]"
                : "text-[var(--ink-soft)] hover:bg-[#fffaf2]/60 hover:text-[#21170f]",
            )}
          >
            {isActive ? (
              <motion.span
                layoutId="site-nav-pill"
                aria-hidden="true"
                transition={{ damping: 32, stiffness: 420, type: "spring" }}
                className="absolute inset-0 rounded-full bg-[#fffaf2] shadow-sm ring-1 ring-[var(--line)]"
              />
            ) : null}
            <span className="relative z-10">{link.label}</span>
          </Link>
        );
      })}
    </nav>
  );
}
