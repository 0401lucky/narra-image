"use client";

/* eslint-disable @next/next/no-img-element */

import { useState, type DragEvent, type FormEvent } from "react";
import {
  Check,
  Copy,
  ImagePlus,
  Loader2,
  RotateCcw,
  Save,
  Sparkles,
  User,
} from "lucide-react";

import { PetToggle } from "@/components/pet/pet-toggle";
import { Alert } from "@/components/ui/alert";
import { getThumbUrl } from "@/lib/image-url";
import { cn } from "@/lib/utils";
import { NICKNAME_MAX_LENGTH, NICKNAME_MIN_LENGTH } from "../constants";

type ProfileSectionProps = {
  avatarFeedback: { text: string; type: "success" | "error" } | null;
  avatarUrl: string | null;
  email: string;
  initialNickname: string | null;
  removingAvatar: boolean;
  uploadingAvatar: boolean;
  userId: string;
  onDismissAvatarFeedback: () => void;
  onPickAvatar: () => void;
  onRemoveAvatar: () => Promise<void>;
  onSaveNickname: (nextNickname: string | null) => Promise<{ ok: boolean; error?: string }>;
  onUploadAvatarFile: (file: File) => Promise<void>;
};

export function ProfileSection({
  avatarFeedback,
  avatarUrl,
  email,
  initialNickname,
  removingAvatar,
  uploadingAvatar,
  userId,
  onDismissAvatarFeedback,
  onPickAvatar,
  onRemoveAvatar,
  onSaveNickname,
  onUploadAvatarFile,
}: ProfileSectionProps) {
  const [nickname, setNickname] = useState(initialNickname ?? "");
  const [savedNickname, setSavedNickname] = useState(initialNickname ?? "");
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ text: string; type: "success" | "error" } | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [copiedId, setCopiedId] = useState(false);

  const trimmed = nickname.trim();
  const isDirty = trimmed !== savedNickname.trim();
  const tooShort = trimmed.length > 0 && trimmed.length < NICKNAME_MIN_LENGTH;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!isDirty || saving) return;

    if (tooShort) {
      setFeedback({ text: `昵称至少需要 ${NICKNAME_MIN_LENGTH} 个字符，或留空恢复匿名`, type: "error" });
      return;
    }

    setSaving(true);
    setFeedback(null);
    const result = await onSaveNickname(trimmed || null);
    setSaving(false);

    if (!result.ok) {
      setFeedback({ text: result.error || "保存失败，请稍后重试", type: "error" });
      return;
    }

    setSavedNickname(trimmed);
    setNickname(trimmed);
    setFeedback({ text: "个人资料已更新并同步", type: "success" });
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setIsDragging(false);
    const file = event.dataTransfer.files?.[0];
    if (file) {
      void onUploadAvatarFile(file);
    }
  }

  async function handleCopyId() {
    try {
      await navigator.clipboard.writeText(userId);
      setCopiedId(true);
      window.setTimeout(() => setCopiedId(false), 1600);
    } catch {
      // 忽略剪贴板权限拒绝
    }
  }

  return (
    <div className="grid gap-5">
      {/* 基本资料表单 */}
      <div className="studio-card rounded-[1.8rem] p-6 md:p-7">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-xl font-semibold tracking-tight text-[var(--ink)]">
              基本资料
            </h2>
            <p className="mt-1.5 text-sm text-[var(--ink-soft)]">
              公开精选作品和作品详情页将优先显示你的昵称；不公开显示登录邮箱。
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handleCopyId()}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-[var(--line)] bg-white/70 px-3 py-1.5 font-mono text-xs text-[var(--ink-soft)] transition hover:border-[var(--accent)]/40 hover:text-[var(--ink)]"
            title="复制账号 ID"
          >
            {copiedId ? (
              <Check className="size-3.5 text-emerald-600" aria-hidden />
            ) : (
              <Copy className="size-3.5" aria-hidden />
            )}
            <span>ID {userId.slice(0, 8)}</span>
          </button>
        </div>

        <form onSubmit={(event) => void handleSubmit(event)} className="mt-6 grid gap-5">
          <div>
            <div className="mb-2 flex items-center justify-between gap-2">
              <label htmlFor="profile-nickname" className="text-sm font-medium text-[var(--ink)]">
                创作者昵称
              </label>
              <span
                className={cn(
                  "font-mono text-xs tabular-nums",
                  tooShort ? "text-rose-600" : "text-[var(--ink-soft)]",
                )}
              >
                {trimmed.length}/{NICKNAME_MAX_LENGTH}
              </span>
            </div>
            <input
              id="profile-nickname"
              type="text"
              placeholder="2-20 个字符，留空则恢复匿名展示"
              value={nickname}
              onChange={(event) => {
                setNickname(event.target.value);
                if (feedback) setFeedback(null);
              }}
              maxLength={NICKNAME_MAX_LENGTH}
              aria-invalid={tooShort}
              className={cn(
                "w-full rounded-xl border bg-[var(--surface)]/65 px-4 py-3 text-sm text-[var(--ink)] outline-none transition placeholder:text-[var(--ink-soft)]/55 focus:bg-white/90 focus:ring-2",
                tooShort
                  ? "border-rose-300 focus:border-rose-400 focus:ring-rose-200"
                  : "border-[var(--line)] focus:border-[var(--accent)] focus:ring-[var(--accent)]/20",
              )}
            />
            <p className={cn("mt-1.5 text-xs", tooShort ? "text-rose-600" : "text-[var(--ink-soft)]")}>
              {tooShort
                ? `昵称至少需要 ${NICKNAME_MIN_LENGTH} 个字符，或清空保存为匿名`
                : trimmed
                  ? `公开画廊与作品署名将显示为「${trimmed}」`
                  : "未设置时，公开作品与画廊将显示为「匿名创作者」"}
            </p>
          </div>

          <div>
            <div className="mb-2 flex items-center justify-between gap-2">
              <label htmlFor="profile-email" className="text-sm font-medium text-[var(--ink)]">
                登录邮箱
              </label>
              <span className="rounded-full border border-[var(--line)] bg-[var(--surface-strong)]/60 px-2.5 py-0.5 text-[11px] text-[var(--ink-soft)]">
                仅自己可见
              </span>
            </div>
            <input
              id="profile-email"
              type="email"
              value={email}
              disabled
              className="w-full cursor-not-allowed rounded-xl border border-[var(--line)] bg-[var(--surface-strong)]/50 px-4 py-3 text-sm text-[var(--ink-soft)] outline-none"
            />
            <p className="mt-1.5 text-xs text-[var(--ink-soft)]">
              邮箱作为登录凭证暂不支持修改。
            </p>
          </div>

          {feedback ? (
            <Alert
              variant={feedback.type === "success" ? "success" : "error"}
              onDismiss={() => setFeedback(null)}
            >
              {feedback.text}
            </Alert>
          ) : null}

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <button
              type="submit"
              disabled={saving || !isDirty || tooShort}
              className="inline-flex cursor-pointer items-center gap-2 rounded-full bg-[var(--ink)] px-6 py-2.5 text-sm font-semibold text-white shadow-md transition hover:-translate-y-0.5 hover:bg-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:translate-y-0"
            >
              {saving ? (
                <Loader2 className="size-4 animate-spin" aria-hidden />
              ) : (
                <Save className="size-4" aria-hidden />
              )}
              {isDirty ? "保存修改" : "已保存最新"}
            </button>
            {isDirty ? (
              <button
                type="button"
                disabled={saving}
                onClick={() => {
                  setNickname(savedNickname);
                  setFeedback(null);
                }}
                className="cursor-pointer rounded-full border border-[var(--line)] bg-white/65 px-4 py-2.5 text-sm font-medium text-[var(--ink-soft)] transition hover:border-[var(--ink)]/30 hover:text-[var(--ink)]"
              >
                撤销修改
              </button>
            ) : null}
          </div>
        </form>
      </div>

      {/* 头像上传与管理 + 桌面宠物偏好 */}
      <div className="grid gap-5 md:grid-cols-2">
        <div className="studio-card rounded-[1.8rem] p-6">
          <h3 className="text-base font-semibold text-[var(--ink)]">头像管理</h3>
          <p className="mt-1 text-xs text-[var(--ink-soft)]">
            支持 JPG、PNG、WebP，单张不超过 2MB，建议使用正方形图片。
          </p>

          <div
            onDragOver={(event) => {
              event.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={handleDrop}
            className={cn(
              "mt-4 flex flex-col items-center gap-4 rounded-2xl border border-dashed p-5 text-center transition",
              isDragging
                ? "border-[var(--accent)] bg-[var(--accent)]/8"
                : "border-[var(--line)] bg-[var(--surface)]/55",
            )}
          >
            <div className="size-16 overflow-hidden rounded-full border-2 border-white bg-[var(--surface-strong)] shadow-sm">
              {avatarUrl ? (
                <img
                  src={getThumbUrl(avatarUrl, 128, 85)}
                  alt="当前头像预览"
                  className="size-full object-cover"
                />
              ) : (
                <div className="flex size-full items-center justify-center bg-gradient-to-br from-[var(--accent)] to-[var(--accent-soft)]">
                  <User className="size-7 text-white" aria-hidden />
                </div>
              )}
            </div>

            <div className="space-y-1">
              <p className="text-xs font-medium text-[var(--ink)]">
                {isDragging ? "松开以上传新头像" : "拖拽图片到这里，或点击按钮选择"}
              </p>
              <p className="text-[11px] text-[var(--ink-soft)]">
                上传后自动同步到顶栏与社区精选署名
              </p>
            </div>

            <div className="flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                disabled={uploadingAvatar || removingAvatar}
                onClick={onPickAvatar}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-[var(--ink)] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[var(--accent)] disabled:opacity-55"
              >
                {uploadingAvatar ? (
                  <Loader2 className="size-3.5 animate-spin" aria-hidden />
                ) : (
                  <ImagePlus className="size-3.5" aria-hidden />
                )}
                {uploadingAvatar ? "上传中..." : "上传新头像"}
              </button>

              {avatarUrl ? (
                <button
                  type="button"
                  disabled={uploadingAvatar || removingAvatar}
                  onClick={() => void onRemoveAvatar()}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-[var(--line)] bg-white/80 px-3.5 py-2 text-xs font-medium text-[var(--ink-soft)] transition hover:border-rose-300 hover:text-rose-600 disabled:opacity-55"
                >
                  {removingAvatar ? (
                    <Loader2 className="size-3.5 animate-spin" aria-hidden />
                  ) : (
                    <RotateCcw className="size-3.5" aria-hidden />
                  )}
                  恢复默认
                </button>
              ) : null}
            </div>
          </div>

          {avatarFeedback ? (
            <Alert
              variant={avatarFeedback.type === "success" ? "success" : "error"}
              onDismiss={onDismissAvatarFeedback}
              className="mt-4"
            >
              {avatarFeedback.text}
            </Alert>
          ) : null}
        </div>

        {/* 界面偏好 */}
        <div className="studio-card flex flex-col justify-between rounded-[1.8rem] p-6">
          <div>
            <div className="flex items-center gap-2">
              <span className="grid size-8 place-items-center rounded-xl bg-[var(--accent)]/12 text-[var(--accent)]">
                <Sparkles className="size-4" aria-hidden />
              </span>
              <h3 className="text-base font-semibold text-[var(--ink)]">界面与陪伴偏好</h3>
            </div>
            <p className="mt-2 text-xs leading-relaxed text-[var(--ink-soft)]">
              桌面宠物仅保存在当前浏览器本地，开启后会在创作台与作品页陪伴你，随时可切换角色或关闭。
            </p>
          </div>

          <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--line)] bg-white/65 px-4 py-3.5">
            <div>
              <p className="text-sm font-medium text-[var(--ink)]">桌面宠物伙伴</p>
              <p className="mt-0.5 text-xs text-[var(--ink-soft)]">点击切换开关或挑选角色</p>
            </div>
            <PetToggle />
          </div>
        </div>
      </div>
    </div>
  );
}
