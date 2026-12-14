"use client";

import { useRouter } from "next/navigation";
import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { motion } from "motion/react";
import { MOTION_SPRING, MOTION_TRANSITION } from "@/lib/motion";
import { formatAppDateKey } from "@/lib/timezone";

import { cn } from "@/lib/utils";
import {
  AVATAR_ALLOWED_TYPES,
  AVATAR_MAX_BYTES,
  SETTINGS_TABS,
} from "./constants";
import { CreditsSection } from "./parts/credits-section";
import { ProfileBanner } from "./parts/profile-banner";
import { ProfileSection } from "./parts/profile-section";
import { SecuritySection } from "./parts/security-section";
import { WorkspaceSection } from "./parts/workspace-section";
import type {
  SerializedCreditActivity,
  SerializedSavedProviderSummary,
  SerializedUserCenterData,
  SettingsQueryNotice,
  SettingsTab,
} from "./types";

type PersonalCenterProps = {
  data: SerializedUserCenterData;
  initialTab?: SettingsTab;
  queryNotice?: SettingsQueryNotice | null;
};

function maskCodeLocally(code: string): string {
  const trimmed = code.trim().toUpperCase();
  if (trimmed.length <= 6) return trimmed;
  return `${trimmed.slice(0, 4)}••••${trimmed.slice(-2)}`;
}

export function PersonalCenter(props: PersonalCenterProps) {
  // Account changes must discard all account-local input and feedback.
  return <AccountCenter key={props.data.user.id} {...props} />;
}

function AccountCenter({
  data,
  initialTab = "profile",
  queryNotice = null,
}: PersonalCenterProps) {
  const router = useRouter();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const tabListRef = useRef<HTMLDivElement>(null);

  const [activeTab, setActiveTab] = useState<SettingsTab>(
    queryNotice ? "security" : initialTab,
  );
  // 只移动分区条，不因 URL 直达或顶部资产卡切换而滚动正文、抢走焦点。
  useLayoutEffect(() => {
    const list = tabListRef.current;
    const tab = list?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!list || !tab || list.scrollWidth <= list.clientWidth) return;
    const bounds = list.getBoundingClientRect();
    const item = tab.getBoundingClientRect();
    if (item.left < bounds.left) list.scrollLeft += item.left - bounds.left;
    else if (item.right > bounds.right) list.scrollLeft += item.right - bounds.right;
  }, [activeTab]);
  const [nickname, setNickname] = useState<string | null>(data.user.nickname);
  const [avatarUrl, setAvatarUrl] = useState<string | null>(data.user.avatarUrl);
  // Successful check-in/redemption responses bridge the next RSC refresh.
  // They never mask a fresh receipt, or reset the tab/filter/profile draft.
  const [pendingCreditView, setPendingCreditView] = useState<{
    source: SerializedUserCenterData;
    credits: number;
    activities: SerializedCreditActivity[];
    checkedInToday: boolean;
    totalCheckIns: number;
  } | null>(null);
  const { credits, checkedInToday, totalCheckIns, activities } = pendingCreditView?.source === data
    ? pendingCreditView
    : {
        credits: data.user.credits,
        checkedInToday: data.checkInSummary.checkedInToday,
        totalCheckIns: data.stats.totalCheckIns,
        activities: data.creditActivities,
      };
  const [hasPassword, setHasPassword] = useState(data.security.hasPassword);
  const [oauthProvider, setOauthProvider] = useState<string | null>(
    data.security.oauthProvider,
  );
  const [savedProvider, setSavedProvider] =
    useState<SerializedSavedProviderSummary | null>(data.savedProvider);

  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [removingAvatar, setRemovingAvatar] = useState(false);
  const [avatarFeedback, setAvatarFeedback] = useState<{
    text: string;
    type: "success" | "error";
  } | null>(null);

  const selectTab = useCallback((nextTab: SettingsTab) => {
    setActiveTab(nextTab);
    if (typeof window !== "undefined") {
      try {
        const url = new URL(window.location.href);
        url.searchParams.set("tab", nextTab);
        window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
      } catch {
        // 忽略历史记录 API 不可用的情况
      }
    }
  }, []);

  const handleUploadAvatarFile = useCallback(
    async (file: File) => {
      setAvatarFeedback(null);

      if (
        !AVATAR_ALLOWED_TYPES.includes(
          file.type as (typeof AVATAR_ALLOWED_TYPES)[number],
        )
      ) {
        setAvatarFeedback({
          text: "头像仅支持 JPG、PNG、WebP 格式",
          type: "error",
        });
        selectTab("profile");
        return;
      }

      if (file.size > AVATAR_MAX_BYTES) {
        setAvatarFeedback({
          text: "头像文件大小不能超过 2MB",
          type: "error",
        });
        selectTab("profile");
        return;
      }

      setUploadingAvatar(true);
      try {
        const formData = new FormData();
        formData.append("avatar", file);
        const response = await fetch("/api/me/avatar", {
          body: formData,
          method: "POST",
        });
        const result = (await response.json().catch(() => ({}))) as {
          data?: { user?: { avatarUrl: string | null } };
          error?: string;
        };

        if (!response.ok || !result.data?.user) {
          setAvatarFeedback({
            text: result.error || "上传失败，请稍后重试",
            type: "error",
          });
          return;
        }

        setAvatarUrl(result.data.user.avatarUrl);
        setAvatarFeedback({ text: "头像已更新并同步", type: "success" });
        router.refresh();
      } catch {
        setAvatarFeedback({ text: "上传头像时发生网络错误", type: "error" });
      } finally {
        setUploadingAvatar(false);
      }
    },
    [router, selectTab],
  );

  const handleRemoveAvatar = useCallback(async () => {
    setRemovingAvatar(true);
    setAvatarFeedback(null);
    try {
      const response = await fetch("/api/me/avatar", { method: "DELETE" });
      const result = (await response.json().catch(() => ({}))) as {
        data?: { user?: { avatarUrl: string | null } };
        error?: string;
      };

      if (!response.ok) {
        setAvatarFeedback({
          text: result.error || "恢复默认头像失败",
          type: "error",
        });
        return;
      }

      setAvatarUrl(null);
      setAvatarFeedback({ text: "已恢复默认头像", type: "success" });
      router.refresh();
    } catch {
      setAvatarFeedback({ text: "操作时发生网络错误", type: "error" });
    } finally {
      setRemovingAvatar(false);
    }
  }, [router]);

  const handleSaveNickname = useCallback(
    async (nextNickname: string | null) => {
      try {
        const response = await fetch("/api/me/profile", {
          body: JSON.stringify({ nickname: nextNickname }),
          headers: { "Content-Type": "application/json" },
          method: "PATCH",
        });
        const result = (await response.json().catch(() => ({}))) as {
          data?: { user?: { nickname: string | null } };
          error?: string;
        };

        if (!response.ok) {
          return { error: result.error || "保存失败", ok: false };
        }

        setNickname(result.data?.user?.nickname ?? nextNickname);
        router.refresh();
        return { ok: true };
      } catch {
        return { error: "保存时发生网络错误", ok: false };
      }
    },
    [router],
  );

  const previewCreditChange = useCallback(
    (nextCredits: number, activity: SerializedCreditActivity) => {
      setPendingCreditView((prev) => {
        const previous = prev?.source === data ? prev : null;
        const checked = previous?.checkedInToday ?? data.checkInSummary.checkedInToday;
        const checkIn = activity.kind === "check_in";
        const rows = previous?.activities ?? data.creditActivities;
        return {
          source: data,
          credits: nextCredits,
          checkedInToday: checked || checkIn,
          totalCheckIns: (previous?.totalCheckIns ?? data.stats.totalCheckIns) + (checkIn && !checked ? 1 : 0),
          activities: checkIn && checked ? rows : [activity, ...rows].slice(0, 20),
        };
      });
      router.refresh();
    },
    [data, router],
  );

  const handleCheckInSuccess = useCallback(
    (nextCredits: number) => {
      const now = new Date();
      previewCreditChange(nextCredits, {
        createdAt: now.toISOString(),
        delta: data.checkInSummary.checkInReward,
        detail: `签到日期 ${formatAppDateKey(now)}`,
        id: `checkin-local:${now.getTime()}`,
        kind: "check_in",
        title: "每日签到奖励",
      });
    },
    [data.checkInSummary.checkInReward, previewCreditChange],
  );

  const handleRedeemSuccess = useCallback(
    (nextCredits: number, rewardCredits: number, code: string) => {
      const now = new Date();
      previewCreditChange(nextCredits, {
        createdAt: now.toISOString(),
        delta: rewardCredits,
        detail: `兑换码 ${maskCodeLocally(code)}`,
        id: `redeem-local:${now.getTime()}`,
        kind: "redeem",
        title: "兑换码到账",
      });
    },
    [previewCreditChange],
  );

  const handlePasswordSaved = useCallback(() => {
    setHasPassword(true);
    router.refresh();
  }, [router]);

  const handleUnlinkLinuxDo = useCallback(async () => {
    try {
      const response = await fetch("/api/me/oauth/linuxdo/unlink", {
        method: "POST",
      });
      const result = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        return { error: result.error || "解绑失败", ok: false };
      }
      setOauthProvider(null);
      router.refresh();
      return { ok: true };
    } catch {
      return { error: "解绑时发生网络错误", ok: false };
    }
  }, [router]);

  const handleClearSavedProvider = useCallback(async () => {
    try {
      const response = await fetch("/api/me/provider-config", {
        method: "DELETE",
      });
      const result = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        return { error: result.error || "清除失败", ok: false };
      }
      setSavedProvider(null);
      router.refresh();
      return { ok: true };
    } catch {
      return { error: "操作时发生网络错误", ok: false };
    }
  }, [router]);

  const handleLogout = useCallback(async () => {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/login");
    router.refresh();
  }, [router]);

  const openAvatarPicker = useCallback(() => {
    fileInputRef.current?.click();
  }, []);

  const statsView = {
    ...data.stats,
    totalCheckIns,
  };

  return (
    <div className="grid min-w-0 grid-cols-1 gap-6 [overflow-wrap:anywhere]">
      {/* 隐藏头像上传输入 */}
      <input
        ref={fileInputRef}
        type="file"
        aria-label="选择头像图片文件"
        accept="image/jpeg,image/png,image/webp"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) void handleUploadAvatarFile(file);
          event.target.value = "";
        }}
      />

      {/* 顶部个人身份与资产横幅 */}
      <ProfileBanner
        avatarUrl={avatarUrl}
        checkedInToday={checkedInToday}
        checkInReward={data.checkInSummary.checkInReward}
        createdAt={data.user.createdAt}
        credits={credits}
        email={data.user.email}
        nickname={nickname}
        oauthProvider={oauthProvider}
        role={data.user.role}
        stats={statsView}
        uploadingAvatar={uploadingAvatar}
        onCheckInSuccess={handleCheckInSuccess}
        onPickAvatar={openAvatarPicker}
        onSelectTab={selectTab}
      />

      {/* 左侧/顶部精致分区导航 + 右侧内容 */}
      <div className="grid min-w-0 grid-cols-1 gap-6 lg:grid-cols-[248px_minmax(0,1fr)] lg:items-start">
        {/* 分区导航：桌面纵向卡片，移动端横向胶囊条 */}
        <nav
          aria-label="个人中心分区"
          className="studio-card min-w-0 rounded-[1.6rem] p-2 lg:sticky lg:top-24 lg:p-2.5"
        >
          <div
            ref={tabListRef}
            role="tablist"
            aria-label="个人中心分区"
            className="flex gap-1.5 overflow-x-auto overscroll-x-contain lg:flex-col lg:gap-1"
          >
            {SETTINGS_TABS.map((tab, index) => {
              const Icon = tab.icon;
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  tabIndex={isActive ? 0 : -1}
                  onKeyDown={(event) => {
                    const count = SETTINGS_TABS.length;
                    let next: number;
                    switch (event.key) {
                      case "ArrowLeft":
                      case "ArrowUp": next = (index + count - 1) % count; break;
                      case "ArrowRight":
                      case "ArrowDown": next = (index + 1) % count; break;
                      case "Home": next = 0; break;
                      case "End": next = count - 1; break;
                      default: return;
                    }
                    event.preventDefault();
                    selectTab(SETTINGS_TABS[next].id);
                    tabListRef.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus({ preventScroll: true });
                  }}
                  aria-selected={isActive}
                  aria-controls={`settings-panel-${tab.id}`}
                  onClick={() => selectTab(tab.id)}
                  className={cn(
                    "relative flex shrink-0 cursor-pointer items-center gap-3 rounded-2xl px-3.5 py-2.5 text-left transition-colors lg:w-full lg:py-3",
                    isActive
                      ? "text-[var(--ink)]"
                      : "text-[var(--ink-soft)] hover:bg-white/55 hover:text-[var(--ink)]",
                  )}
                >
                  {isActive ? (
                    <motion.span
                      layoutId="settings-tab-pill"
                      aria-hidden="true"
                      transition={MOTION_SPRING.snappy}
                      className="absolute inset-0 rounded-2xl border border-[var(--accent)]/25 bg-white/95 shadow-[0_6px_18px_rgba(94,58,33,0.08)]"
                    />
                  ) : null}

                  <span
                    className={cn(
                      "relative z-10 grid size-8 shrink-0 place-items-center rounded-xl transition-colors",
                      isActive
                        ? "bg-[var(--accent)]/12 text-[var(--accent)]"
                        : "bg-[var(--surface-strong)]/60 text-[var(--ink-soft)]",
                    )}
                  >
                    <Icon className="size-4" aria-hidden />
                  </span>

                  <span className="relative z-10 min-w-0">
                    <span className="block whitespace-nowrap text-sm font-semibold leading-tight">
                      {tab.label}
                    </span>
                    <span className="mt-0.5 hidden truncate text-[11px] text-[var(--ink-soft)] lg:block">
                      {tab.description}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        </nav>

        {/* 分区内容舞台 */}
        <motion.div
          key={activeTab}
          id={`settings-panel-${activeTab}`}
          role="tabpanel"
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={MOTION_TRANSITION.enter}
          className="min-w-0"
        >
          {activeTab === "profile" ? (
            <ProfileSection
              avatarFeedback={avatarFeedback}
              avatarUrl={avatarUrl}
              email={data.user.email}
              initialNickname={nickname}
              removingAvatar={removingAvatar}
              uploadingAvatar={uploadingAvatar}
              userId={data.user.id}
              onDismissAvatarFeedback={() => setAvatarFeedback(null)}
              onPickAvatar={openAvatarPicker}
              onRemoveAvatar={handleRemoveAvatar}
              onSaveNickname={handleSaveNickname}
              onUploadAvatarFile={handleUploadAvatarFile}
            />
          ) : null}

          {activeTab === "credits" ? (
            <CreditsSection
              activities={activities}
              creator={data.creator}
              checkedInToday={checkedInToday}
              checkInReward={data.checkInSummary.checkInReward}
              credits={credits}
              totalCheckIns={totalCheckIns}
              totalCreditsSpent={data.stats.totalCreditsSpent}
              onCheckInSuccess={handleCheckInSuccess}
              onRedeemSuccess={handleRedeemSuccess}
            />
          ) : null}

          {activeTab === "security" ? (
            <SecuritySection
              email={data.user.email}
              hasPassword={hasPassword}
              linuxdoEnabled={data.security.linuxdoEnabled}
              oauthProvider={oauthProvider}
              queryNotice={queryNotice}
              onLogout={handleLogout}
              onPasswordSaved={handlePasswordSaved}
              onUnlinkLinuxDo={handleUnlinkLinuxDo}
            />
          ) : null}

          {activeTab === "workspace" ? (
            <WorkspaceSection
              role={data.user.role}
              savedProvider={savedProvider}
              stats={statsView}
              onClearSavedProvider={handleClearSavedProvider}
            />
          ) : null}
        </motion.div>
      </div>
    </div>
  );
}
