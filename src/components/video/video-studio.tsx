"use client";

// 视频工作区容器：左参数面板 · 中预览舞台 · 底部历史时间线。
// 复用 create 的 useImagePoller（仅看 status，媒体类型无关）；提交沿用 /api/generate。
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Film, SlidersHorizontal } from "lucide-react";
import { useRouter } from "next/navigation";

import { useImagePoller } from "@/components/create/hooks/use-image-poller";
import type { GenerationItem, StudioTurnstile, ViewerUser } from "@/components/create/types";
import { Alert } from "@/components/ui/alert";
import { cn } from "@/lib/utils";
import {
  TurnstileWidget,
  type TurnstileWidgetHandle,
} from "@/components/auth/turnstile-widget";

import { resolveVideoSize } from "./constants";
import type { VideoChannelInfo } from "./types";
import { initialVideoDraft, restoreVideoDraft, type VideoDraft } from "./video-draft";
import { VideoComposer } from "./parts/video-composer";
import { VideoStage } from "./parts/video-stage";
import { VideoHistoryRail } from "./parts/video-history-rail";

type VideoStudioProps = {
  currentUser: ViewerUser;
  initialGenerations?: GenerationItem[];
  channels?: VideoChannelInfo[];
  turnstile?: StudioTurnstile | null;
};

const EMPTY_GENERATIONS: GenerationItem[] = [];
const EMPTY_CHANNELS: VideoChannelInfo[] = [];

// 与 lg:flex 一致；切换参数时卸载不可见播放器，避免后台继续放音。
const MOBILE_VIDEO = "(width < 64rem)";
function subscribeLayout(notify: () => void) {
  const media = window.matchMedia?.(MOBILE_VIDEO);
  media?.addEventListener("change", notify);
  return () => media?.removeEventListener("change", notify);
}
function isMobileLayout() {
  return window.matchMedia?.(MOBILE_VIDEO)?.matches ?? false;
}

export function VideoStudio({
  currentUser,
  initialGenerations = EMPTY_GENERATIONS,
  channels = EMPTY_CHANNELS,
  turnstile = null,
}: VideoStudioProps) {
  const router = useRouter();
  const mobile = useSyncExternalStore(subscribeLayout, isMobileLayout, () => false);
  const [panel, setPanel] = useState<"parameters" | "result">("parameters");
  const resultButton = useRef<HTMLButtonElement>(null);
  const [isPending, setPending] = useState(false);
  const submitting = useRef(false);
  const revision = useRef(0);
  const [notice, setNotice] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const clearToken = useCallback(() => setTurnstileToken(null), []);
  const turnstileWidgetRef = useRef<TurnstileWidgetHandle>(null);
  const needsTurnstile = Boolean(
    turnstile?.isEnabled && turnstile?.siteKey && turnstile?.protectGenerate,
  );

  const [draft, setDraft] = useState(() => initialVideoDraft(channels[0]));
  const { generationType, prompt, referenceImage, selectedChannelId, model, durationSeconds, aspectRatio, resolution } = draft;
  const selectedChannel = channels.find((channel) => channel.id === selectedChannelId);
  useEffect(() => {
    if (referenceImage) return () => URL.revokeObjectURL(referenceImage.previewUrl);
  }, [referenceImage]);

  const [generations, setGenerations] = useState<GenerationItem[]>(initialGenerations);
  const [selectedId, setSelectedId] = useState<string | null>(initialGenerations[0]?.id ?? null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  // 轮询：pending 任务持续拉取 /api/me/generations/{id}，命中终态写回。
  const handlePollerUpdate = useCallback((updated: GenerationItem) => {
    setGenerations((current) => current.map((g) => (g.id === updated.id ? updated : g)));
    if (updated.status !== "pending") {
      router.refresh();
    }
  }, [router]);
  useImagePoller({ generations, onUpdate: handlePollerUpdate });

  const selectedGeneration = useMemo(
    () => generations.find((g) => g.id === selectedId) ?? generations[0] ?? null,
    [generations, selectedId],
  );

  const modelOptions = useMemo(() => {
    const channelModels = selectedChannel?.models ?? [];
    if (channelModels.includes(model)) return channelModels;
    return [model, ...channelModels];
  }, [selectedChannel?.models, model]);

  const canSubmit =
    Boolean(prompt.trim()) &&
    (generationType === "text_to_video" || referenceImage !== null) &&
    (!needsTurnstile || turnstileToken !== null);

  function editDraft(patch: Partial<VideoDraft>) {
    revision.current++;
    setDirty(true);
    setNotice(null);
    setDraft((current) => ({ ...current, ...patch }));
  }

  function handleChannelChange(id: string) {
    const channel = channels.find((candidate) => candidate.id === id);
    if (channel) editDraft({
      selectedChannelId: id,
      model: channel.models.includes(model) ? model : channel.defaultModel,
    });
  }

  function handlePickReference(file: File | null) {
    editDraft(file
      ? { generationType: "image_to_video", referenceImage: { file, previewUrl: URL.createObjectURL(file) } }
      : { referenceImage: null });
  }

  function showResult(id: string) {
    revision.current++;
    setSelectedId(id);
    setPanel("result");
    if (mobile) resultButton.current?.focus({ preventScroll: true });
  }

  function loadFailedParameters() {
    if (!selectedGeneration) return;
    const restored = restoreVideoDraft(selectedGeneration, channels);
    if (restored && dirty && !window.confirm("载入这次失败的参数会替换当前草稿和首帧，是否继续？")) return;
    setPanel("parameters");
    if (!restored) {
      setNotice("原渠道、模型或参数已不可用，未更改当前草稿。");
    } else {
      editDraft(restored);
      setError(null);
      setNotice(restored.generationType === "image_to_video"
        ? "已载入参数，请重新上传首帧，确认后再生成。"
        : "已载入参数，确认后再生成。");
    }
    requestAnimationFrame(() => {
      const input = textareaRef.current;
      input?.closest("aside")?.scrollTo?.({ top: 0 });
      input?.focus({ preventScroll: true });
    });
  }

  async function handleSubmit() {
    if (!currentUser) {
      router.push("/login");
      return;
    }
    if (!canSubmit || submitting.current) return;
    submitting.current = true;
    setPending(true);
    setNotice(null);
    setError(null);
    const submittedAt = revision.current;
    // 保留草稿至收到明确的入队回执；在途改稿、载入或历史选择优先。
    const snapshot = draft;
    try {
      const size = resolveVideoSize(aspectRatio, resolution);
      let response: Response;

      if (snapshot.generationType === "image_to_video" && snapshot.referenceImage) {
        const formData = new FormData();
        formData.append("generationType", "image_to_video");
        formData.append("model", model);
        formData.append("prompt", snapshot.prompt);
        formData.append("providerMode", "built_in");
        formData.append("size", size);
        formData.append("durationSeconds", String(durationSeconds));
        formData.append("aspectRatio", aspectRatio);
        if (selectedChannelId) formData.append("channelId", selectedChannelId);
        formData.append("image", snapshot.referenceImage.file);
        if (turnstileToken) formData.append("turnstileToken", turnstileToken);
        response = await fetch("/api/generate", { method: "POST", body: formData });
      } else {
        response = await fetch("/api/generate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            aspectRatio,
            channelId: selectedChannelId,
            customProvider: null,
            durationSeconds,
            generationType: "text_to_video",
            model,
            prompt: snapshot.prompt,
            providerMode: "built_in",
            size,
            turnstileToken: turnstileToken || undefined,
          }),
        });
      }

      const result = (await response.json()) as {
        data?: { generation: GenerationItem };
        error?: string;
      };

      if (!response.ok) {
        setError(result.error || "生成失败，请稍后再试");
        return;
      }
      const generation = result.data?.generation;
      if (!generation) {
        setError("服务端没有返回任务");
        return;
      }

      setGenerations((current) => [generation, ...current]);
      if (revision.current === submittedAt) {
        setDraft({ ...snapshot, prompt: "", referenceImage: null, generationType: "text_to_video" });
        setDirty(false);
        showResult(generation.id);
      }
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "生成失败，请稍后再试");
    } finally {
      submitting.current = false;
      setPending(false);
      if (needsTurnstile) {
        clearToken();
        turnstileWidgetRef.current?.reset();
      }
    }
  }

  async function handleDownload(url: string) {
    try {
      const proxyUrl = `/api/proxy-video?url=${encodeURIComponent(url)}`;
      const response = await fetch(proxyUrl);
      if (!response.ok || !response.headers.get("content-type")?.startsWith("video/")) {
        throw new Error("视频下载失败");
      }
      const blob = await response.blob();
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = blobUrl;
      a.download = "narra-video.mp4";
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(blobUrl);
    } catch {
      window.open(url, "_blank", "noopener,noreferrer");
    }
  }

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-[linear-gradient(180deg,#faf6ef_0%,#f2e9dc_100%)]">
      <div role="group" aria-label="视频工作区" className="mx-3 my-1.5 flex shrink-0 rounded-xl border border-[var(--line)] bg-[#f4ebde] p-0.5 lg:hidden">
        <button
          type="button"
          aria-pressed={panel === "parameters"}
          onClick={() => setPanel("parameters")}
          className={cn("flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-lg text-sm font-semibold transition-colors", panel === "parameters" ? "bg-white shadow-2xs" : "text-[var(--ink-soft)]")}
        >
          <SlidersHorizontal aria-hidden className="size-4" /> 参数
        </button>
        <button
          type="button"
          ref={resultButton}
          aria-pressed={panel === "result"}
          onClick={() => setPanel("result")}
          className={cn("flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-lg text-sm font-semibold transition-colors", panel === "result" ? "bg-white shadow-2xs" : "text-[var(--ink-soft)]")}
        >
          <Film aria-hidden className="size-4" /> 结果
        </button>
      </div>
      {mobile && panel === "result" && error && (
        <Alert className="mx-3 mb-2 max-h-[25dvh] shrink-0 overflow-auto text-xs [overflow-wrap:anywhere]" onDismiss={() => setError(null)}>
          {error}
        </Alert>
      )}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <VideoComposer
          ref={textareaRef}
          active={panel === "parameters"}
          notice={notice}
          generationType={generationType}
          onChangeGenerationType={(value) => editDraft({ generationType: value })}
          prompt={prompt}
          onChangePrompt={(value) => editDraft({ prompt: value })}
          referenceImage={referenceImage}
          onPickReference={handlePickReference}
          channels={channels}
          selectedChannelId={selectedChannelId}
          onChangeChannel={handleChannelChange}
          modelOptions={modelOptions}
          model={model}
          onChangeModel={(value) => editDraft({ model: value })}
          durationSeconds={durationSeconds}
          onChangeDuration={(value) => editDraft({ durationSeconds: value })}
          aspectRatio={aspectRatio}
          onChangeAspectRatio={(value) => editDraft({ aspectRatio: value })}
          resolution={resolution}
          onChangeResolution={(value) => editDraft({ resolution: value })}
          videoCreditCost={selectedChannel?.videoCreditCost ?? null}
          isPending={isPending}
          error={mobile && panel === "result" ? null : error}
          onDismissError={() => setError(null)}
          canSubmit={canSubmit}
          onSubmit={handleSubmit}
          turnstileSlot={
            needsTurnstile && turnstile?.siteKey ? (
              <TurnstileWidget
                ref={turnstileWidgetRef}
                siteKey={turnstile.siteKey}
                onVerify={setTurnstileToken}
                onExpire={clearToken}
                onError={clearToken}
              />
            ) : undefined
          }
        />

        <div className={cn("min-h-0 min-w-0 flex-1 lg:flex", panel === "result" ? "flex" : "hidden")}>
          {(!mobile || panel === "result") && (
            <VideoStage
              key={selectedGeneration?.id}
              generation={selectedGeneration}
              onDownload={handleDownload}
              onRetry={loadFailedParameters}
            />
          )}
        </div>
      </div>

      <VideoHistoryRail
        generations={generations}
        selectedId={selectedGeneration?.id ?? null}
        onSelect={showResult}
      />
    </div>
  );
}
