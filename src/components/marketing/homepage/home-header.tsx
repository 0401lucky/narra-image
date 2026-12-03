import Link from "next/link";

import { HeaderCreditsPill } from "@/components/marketing/header-credits-pill";
import { UserAccountMenu } from "@/components/marketing/user-account-menu";
import { PetToggle } from "@/components/pet/pet-toggle";
import { cn } from "@/lib/utils";

import { MobileNav } from "../mobile-nav";
import { GITHUB_URL } from "./constants";
import { GithubMark } from "./github-mark";
import type { HomeHeaderProps } from "./types";
import styles from "./header.module.css";
import homeStyles from "./homepage.module.css";

export function HomeHeader({
  currentUser,
  links,
  drawerLinks,
  activeHref,
  className,
  checkInSummary,
}: HomeHeaderProps) {
  const mobileLinks = drawerLinks ?? links;

  return (
    <header className={cn(homeStyles.scope, styles.headerScope, styles.header, className)}>
      <div className={styles.brand}>
        <Link href="/" prefetch={false} className={styles.wordmark} aria-label="Narra Image 首页">
          <strong>NARRA</strong>
          <span>Image</span>
        </Link>
        <a
          className={styles.github}
          href={GITHUB_URL}
          target="_blank"
          rel="noopener noreferrer"
          aria-label="GitHub 仓库"
          title="GitHub 仓库"
        >
          <GithubMark />
        </a>
      </div>
      <nav className={styles.navigation} aria-label="主导航">
        {links.map((link) => (
          <Link
            key={link.href}
            href={link.href}
            prefetch={false}
            aria-current={activeHref === link.href ? "page" : undefined}
          >
            {link.label}
          </Link>
        ))}
      </nav>
      <div className={styles.account}>
        {currentUser ? (
          <>
            <HeaderCreditsPill
              credits={currentUser.credits}
              checkInSummary={checkInSummary}
            />
            <span className={styles.pet}>
              <PetToggle variant="compact" />
            </span>
            <UserAccountMenu currentUser={currentUser} activeHref={activeHref} />
          </>
        ) : (
          <Link href="/login" prefetch={false} className={styles.login}>
            登录开启
          </Link>
        )}
        <MobileNav
          variant="home"
          currentUser={currentUser}
          links={[...mobileLinks]}
          activeHref={activeHref}
          checkInSummary={checkInSummary}
        />
      </div>
    </header>
  );
}
