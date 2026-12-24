"use client";

// 创作台容器组件：三栏生图工作台（左生成记录 · 中参数工作台 · 右生成结果）+ 画布模式共存。
// 仅负责状态编排、请求生命周期与子组件接线；UI 区块与状态逻辑拆分在同目录 hooks / parts / utils / size-controls 下。
import { Image as ImageIcon, SlidersHorizontal } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ClipboardEvent } from "react";
import { useRouter } from "next/navigation";
import dynamic from "next/dynamic";

import {
  type GenerationModeration,
  type GenerationQuality,
  type GenerationType,
} from "@/lib/types";
import { calculateGenerationCost } from "@/lib/credits";
import { isImageAvailable } from "@/lib/storage/image-availability";
import {
  TurnstileWidget,
  type TurnstileWidgetHandle,
} from "@/components/auth/turnstile-widget";
import { Alert } from "@/components/ui/alert";
import { imageDownloadName } from "@/components/works/download-image";
import { canvasGenerationParametersSchema } from "@/lib/validators";
import { cn } from "@/lib/utils";

import { GIF_UNAVAILABLE, MAX_REFERENCE_IMAGES } from "./constants";
import { getGifHistoryQuote, getStudioGifQuote, gifIntentKey } from "./studio-gif";
import { getGenerationDisplayStatus } from "./generation-display-status";
import { isGenerationItem } from "./generation-item";
import { useCanvasDocuments } from "./hooks/use-canvas-documents";
import { useCanvasEditor } from "./hooks/use-canvas-editor";
import { useCanvasImageViewer } from "./hooks/use-canvas-image-viewer";
import { useCanvasRuntimeLease } from "./hooks/use-canvas-runtime-lease";
import { useReferenceImages } from "./hooks/use-reference-images";
import { useStudioJobs } from "./hooks/use-studio-jobs";
import { useStudioMode, type StudioMode } from "./hooks/use-studio-mode";
import { useWorkbenchHistoryMotion } from "./hooks/use-workbench-history-motion";
import { useWorkbenchRecords } from "./hooks/use-workbench-records";
import { GalleryRemixNotice, type GalleryRemixOffer } from "./parts/gallery-remix-notice";
import { CanvasLazyPane } from "./parts/canvas-lazy-pane";
import { CanvasRuntimeDialog } from "./parts/canvas-runtime-dialog";
import type { CanvasNodeTarget } from "./parts/canvas-stage";
import { StudioGlyph } from "./parts/studio-glyph";
import { StudioModeSwitch } from "./parts/studio-mode-switch";
import { WorkbenchComposer } from "./parts/workbench-composer";
import { WorkbenchHistoryRail } from "./parts/workbench-history-rail";
import { WorkbenchResultStage } from "./parts/workbench-result-stage";
import {
  DEFAULT_SIZE_CONTROL_STATE,
  applyDimensionAlignment,
  deriveSizeControlState,
  selectAspectRatio,
  selectResolutionTier,
  swapDimensions,
  toggleAlignMultiple16,
  updateDimensionInputs,
  type AspectRatioPreset,
  type ResolutionOptionValue,
  type SizeControlState,
} from "./size-controls";
import type {
  ChannelInfo,
  CustomProviderDraft,
  GenerationItem,
  ProviderSelectionMode,
  SavedProviderInfo,
  StudioOutputFormat,
  StudioGifQuote,
  StudioTurnstile,
  ViewerUser,
} from "./types";
import { getGenerationSourceImageUrls, toReusableGenerationConfig } from "./utils";
import { getWorkbenchRetryPlan } from "./workbench-retry";

const ImageZoomModal = dynamic(
  () => import("./parts/image-zoom-modal").then((mod) => mod.ImageZoomModal),
  { ssr: false },
);
const PromptPickerModal = dynamic(
  () => import("./parts/prompt-picker-modal").then((mod) => mod.PromptPickerModal),
  { ssr: false },
);
const WorksPickerModal = dynamic(
  () => import("./parts/works-picker-modal").then((mod) => mod.WorksPickerModal),
  { ssr: false },
);

type GeneratorStudioProps = {
  ownerId: string;
  canvasEnabled?: boolean;
  compact?: boolean;
  checkInSummary: {
    checkInReward: number;
    checkedInToday: boolean;
  };
  currentUser: ViewerUser;
  initialGenerations?: GenerationItem[];
  initialHasMore?: boolean;
  initialNextCursor?: string | null;
  initialPrompt?: string;
  remixOffer?: GalleryRemixOffer;
  channels?: ChannelInfo[];
  savedProvider?: SavedProviderInfo | null;
  turnstile?: StudioTurnstile | null;
};

const EMPTY_GENERATIONS: GenerationItem[] = [];
const EMPTY_CHANNELS: ChannelInfo[] = [];

// 与 lg:flex 的断点对齐。只切换反馈位置和焦点范围，不重挂草稿或任务。
const TABBED_LAYOUT = "(width < 64rem)";
function subscribeLayout(notify: () => void) {
  const query = window.matchMedia?.(TABBED_LAYOUT);
  query?.addEventListener("change", notify);
  return () => query?.removeEventListener("change", notify);
}

function usesTabs() {
  return window.matchMedia?.(TABBED_LAYOUT)?.matches ?? false;
}

type StudioRequest = {
  controller: AbortController;
  isCurrent: () => boolean;
  finish: () => void;
};

type CustomProviderSubmitPayload = {
  apiKey: string;
  baseUrl: string;
  label: string;
  model: string;
  models: string[];
  remember: boolean;
};

type CustomProviderSubmitResult = {
  error?: string;
  payload: CustomProviderSubmitPayload | null;
};

type GenerateSnapshot = {
  gifQuote: StudioGifQuote | null;
  challenge: { token: string | null; revision: number };
  needsTurnstile: boolean;
  count: number;
  customProvider: CustomProviderSubmitPayload | null;
  generationType: Extract<GenerationType, "text_to_image" | "image_to_image">;
  model: string;
  moderation: GenerationModeration;
  negativePrompt: string;
  outputCompression: number;
  outputFormat: StudioOutputFormat;
  prompt: string;
  providerMode: ProviderSelectionMode;
  quality: GenerationQuality;
  referenceImages: Array<{ id: string; file: File | null; previewUrl: string; sourceUrl?: string }>;
  customProviderBaseUrl: string;
  customProviderLabel: string;
  customProviderModels: string[];
  customProviderRemember: boolean;
  selectedChannelId: string | null;
  size: string;
};

type ZoomState = {
  url: string;
  meta?: { dimensionLabel?: string; ratioLabel?: string };
  recordId?: string;
  imageId?: string;
  trigger?: HTMLElement;
};

export function GeneratorStudio(props: GeneratorStudioProps) {
  // 同一账户刷新只更新服务端目录/余额；切换账户则销毁所有草稿、预览与请求作用域。
  return <StudioWorkspace key={props.ownerId} {...props} />;
}

function StudioWorkspace({
  ownerId,
  canvasEnabled = false,
  currentUser,
  initialGenerations = EMPTY_GENERATIONS,
  initialHasMore = false,
  initialNextCursor = null,
  initialPrompt = "",
  remixOffer,
  channels = EMPTY_CHANNELS,
  savedProvider = null,
  turnstile = null,
}: GeneratorStudioProps) {
  const router = useRouter();
  const { mode, canvasReadOnly, touchPresentation, changeMode } = useStudioMode(ownerId, canvasEnabled);

  const [submission, setSubmission] = useState<{ retryId?: string; count: number; chargeLabel: string } | null>(null);
  const isPending = submission !== null;
  const [error, setError] = useState<string | null>(null);
  const [cancellingIds, setCancellingIds] = useState<ReadonlySet<string>>(() => new Set());
  const [cancelErrors, setCancelErrors] = useState<ReadonlyMap<string, string>>(() => new Map());
  const [clipboardNotice, setClipboardNotice] = useState<string | null>(null);
  const [pendingDraftAction, setPendingDraftAction] = useState<{ recordId: string | null } | null>(null);
  const [requiredReferences, setRequiredReferences] = useState(0);
  const [submissionReview, setSubmissionReview] = useState<"needed" | "checking" | "reviewed" | "failed" | null>(null);
  const uncertainSubmission = useRef(false);
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [promptPickerOpen, setPromptPickerOpen] = useState(false);
  const [worksTrigger, setWorksTrigger] = useState<HTMLButtonElement | null>(null);
  const historyReturnRef = useRef<HTMLButtonElement>(null);
  const resultTabRef = useRef<HTMLButtonElement>(null);
  const [historyDrawerOpen, setHistoryDrawerOpen] = useState(false);
  const [mobileTab, setMobileTab] = useState<"workbench" | "result">("workbench");
  const tabbed = useSyncExternalStore(subscribeLayout, usesTabs, () => false);
  if (!tabbed && historyDrawerOpen) setHistoryDrawerOpen(false);
  const composerHidden = tabbed && mobileTab === "result";
  const [zoomState, setZoomState] = useState<ZoomState | null>(null);

  const promptTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const runtimeRef = useRef({
    active: false, epoch: 0, requests: new Set<AbortController>(), cancelling: new Set<string>(),
  });
  const submitPendingRef = useRef(false);
  const unresolvedGifs = useRef(new Map<string, string>());
  const providerProbeRef = useRef<StudioRequest | null>(null);
  const challengeRef = useRef<{ token: string | null; revision: number }>({ token: null, revision: 0 });
  const turnstileWidgetRef = useRef<TurnstileWidgetHandle>(null);

  useEffect(() => {
    const runtime = runtimeRef.current;
    runtime.active = true;
    runtime.epoch += 1;
    return () => {
      runtime.active = false;
      runtime.epoch += 1;
      runtime.requests.forEach((controller) => controller.abort());
      runtime.requests.clear();
      runtime.cancelling.clear();
      submitPendingRef.current = false;
    };
  }, []);

  const beginRequest = useCallback((): StudioRequest | null => {
    const runtime = runtimeRef.current;
    if (!runtime.active) return null;
    const epoch = runtime.epoch;
    const controller = new AbortController();
    runtime.requests.add(controller);
    return {
      controller,
      isCurrent: () => runtime.active && runtime.epoch === epoch && !controller.signal.aborted,
      finish: () => runtime.requests.delete(controller),
    };
  }, []);

  const updateChallenge = useCallback((token: string | null) => {
    if (!runtimeRef.current.active) return;
    challengeRef.current = { token, revision: challengeRef.current.revision + 1 };
    setTurnstileToken(token);
  }, []);
  const clearChallenge = useCallback(() => updateChallenge(null), [updateChallenge]);

  const needsTurnstile = Boolean(
    turnstile?.isEnabled && turnstile?.siteKey && turnstile?.protectGenerate,
  );

  // 工作台参数草稿
  const [prompt, setPrompt] = useState(initialPrompt);
  const [negativePrompt, setNegativePrompt] = useState("");
  const [selectedChannelId, setSelectedChannelId] = useState<string | null>(channels[0]?.id ?? null);
  const selectedChannel = useMemo(
    () => channels.find((item) => item.id === selectedChannelId) ?? channels[0] ?? null,
    [channels, selectedChannelId],
  );
  const [model, setModel] = useState(selectedChannel?.defaultModel || "gpt-image-2");
  const [providerMode, setProviderMode] = useState<ProviderSelectionMode>("built_in");
  const [customProvider, setCustomProvider] = useState<CustomProviderDraft>(() => ({
    apiKey: "",
    baseUrl: savedProvider?.baseUrl ?? "https://api.openai.com/v1",
    label: savedProvider?.label ?? "我的 API",
    model: savedProvider?.model ?? selectedChannel?.defaultModel ?? "gpt-image-2",
    models: savedProvider?.models ?? [],
    remember: Boolean(savedProvider),
  }));
  const [customProviderProbePending, setCustomProviderProbePending] = useState(false);
  const [customProviderProbeMessage, setCustomProviderProbeMessage] = useState<string | null>(null);
  const [sizeState, setSizeState] = useState<SizeControlState>(DEFAULT_SIZE_CONTROL_STATE);
  const [quality, setQuality] = useState<GenerationQuality>("auto");
  const [outputFormat, setOutputFormat] = useState<StudioOutputFormat>("png");
  const [gifFrames, setGifFrames] = useState<number | null>(null);
  const [gifFrameDurationMs, setGifFrameDurationMs] = useState<number | null>(null);
  const [outputCompression, setOutputCompression] = useState(100);
  const [moderation, setModeration] = useState<GenerationModeration>("auto");
  const [count, setCount] = useState(1);

  const {
    referenceImages,
    addFiles,
    addUrl,
    removeImage,
    removedPosition,
    undoRemove,
    moveImage,
    reorderImage,
    clear: clearReferenceImages,
    setImages: setReferenceImages,
  } = useReferenceImages();

  // 扁平生成记录
  const {
    records,
    selectedId,
    selectedRecord,
    checkedIds,
    allChecked,
    hasMore,
    loadingMore,
    loadError,
    hiding,
    notice: historyNotice,
    dismissNotice: dismissHistoryNotice,
    selectRecord,
    toggleCheck,
    toggleSelectAll,
    prependRecord,
    updateRecord,
    loadMore,
    refreshRecent,
    hideRecords,
  } = useWorkbenchRecords({
    ownerId,
    initialGenerations,
    initialHasMore,
    initialNextCursor,
  });

  const historyMotion = useWorkbenchHistoryMotion(
    records, selectedId, tabbed, mode === "conversation" && (!tabbed || mobileTab === "result"),
  );

  // 根任务轮询器与权威可用性缓存（工作台与画布共用）
  const knownStatusesRef = useRef(new Map<string, GenerationItem["status"]>());
  const registeredJobsRef = useRef(new Map<string, GenerationItem>());
  const clearCancelError = useCallback((id: string) => {
    setCancelErrors((current) => {
      if (!current.has(id)) return current;
      const next = new Map(current);
      next.delete(id);
      return next;
    });
  }, []);
  const handleWorkbenchJobUpdate = useCallback((updated: GenerationItem) => {
    const previous = knownStatusesRef.current.get(updated.id);
    knownStatusesRef.current.set(updated.id, updated.status);
    updateRecord(updated);
    if (previous === "pending" && updated.status !== "pending") {
      clearCancelError(updated.id);
      router.refresh();
    }
  }, [clearCancelError, router, updateRecord]);

  const { registerWorkbench, getJob, updateJob, canvasJobs } = useStudioJobs({
    ownerId,
    onWorkbenchUpdate: handleWorkbenchJobUpdate,
  });

  // Canvas 模式 hooks（完整保留既有画布契约与独立运行）
  const defaultCanvasParameters = useMemo(() => canvasGenerationParametersSchema.parse({
    model: channels[0]?.defaultModel || "gpt-image-2",
    // 环境兜底不是可持久化的渠道 ID，不能让画布默认参数阻塞普通工作台。
    channelId: channels[0]?.id === "__env__" ? null : channels[0]?.id ?? null,
  }), [channels]);
  const canvasRuntime = useCanvasRuntimeLease({
    ownerId,
    enabled: canvasEnabled,
    readOnly: canvasReadOnly,
    savedProvider,
    turnstile,
  });
  const { controller: canvasController, snapshot: canvasSnapshot } = useCanvasDocuments({
    ownerId,
    enabled: canvasEnabled,
    readOnly: canvasReadOnly,
    defaultParameters: defaultCanvasParameters,
    jobs: canvasJobs,
    acquireTransientLease: canvasRuntime.acquireTransientLease,
  });
  const canvasEditor = useCanvasEditor(canvasSnapshot, canvasController);
  const canvasViewer = useCanvasImageViewer(canvasController, getJob);

  useEffect(() => {
    let live = true;
    let refreshQueued = false;
    const unsubscribe = canvasJobs.subscribe((origin, job) => {
      if (origin.ownerId !== ownerId) return;
      const previous = knownStatusesRef.current.get(job.id);
      knownStatusesRef.current.set(job.id, job.status);
      if (previous !== undefined && (previous !== "pending" || job.status === "pending")) return;
      if (refreshQueued) return;
      refreshQueued = true;
      queueMicrotask(() => {
        refreshQueued = false;
        if (live) router.refresh();
      });
    });
    return () => {
      live = false;
      unsubscribe();
    };
  }, [canvasJobs, ownerId, router]);

  // 把可见工作台任务注册到根 poller，并在 canonical 变化时单向收敛写回。
  useEffect(() => {
    for (const record of records) {
      if (registeredJobsRef.current.get(record.id) === record) continue;
      if (!knownStatusesRef.current.has(record.id)) {
        knownStatusesRef.current.set(record.id, record.status);
      }
      const canonical = registerWorkbench(record);
      registeredJobsRef.current.set(record.id, canonical);
      if (canonical !== record) updateRecord(canonical);
    }
  }, [records, registerWorkbench, updateRecord]);

  const modelOptions = useMemo(() => Array.from(new Set([
    model, ...(selectedChannel?.models ?? []),
    ...(selectedChannel?.defaultModel ? [selectedChannel.defaultModel] : []),
  ])), [selectedChannel?.models, selectedChannel?.defaultModel, model]);

  const customModelOptions = useMemo(() => {
    const models = customProvider.models.filter((item) => item.trim().length > 0);
    if (customProvider.model && !models.includes(customProvider.model)) {
      return [customProvider.model, ...models];
    }
    return models;
  }, [customProvider.model, customProvider.models]);

  const activeModel = providerMode === "custom" ? customProvider.model : model;
  const savedProviderConfigured = Boolean(savedProvider);
  const gifQuote = getStudioGifQuote(
    providerMode, selectedChannel?.id === selectedChannelId ? selectedChannel : null, model,
    gifFrames, gifFrameDurationMs,
  );
  const isGif = outputFormat === "gif";
  const outputCount = isGif ? 1 : count;
  const missingReferences = Math.max(0, requiredReferences - referenceImages.length);
  const hasDraft = Boolean(prompt.trim() || negativePrompt.trim() || referenceImages.length || requiredReferences
    || providerMode !== "built_in" || quality !== "auto" || outputFormat !== "png"
    || sizeState.size !== "auto" || count !== 1 || moderation !== "auto" || outputCompression !== 100
    || selectedChannelId !== (channels[0]?.id ?? null) || model !== (channels[0]?.defaultModel ?? "gpt-image-2"));
  const retry = selectedRecord
    ? getWorkbenchRetryPlan(selectedRecord, channels, providerMode, selectedChannelId)
    : { plan: null, reason: null };
  const hasValidBuiltInModel = Boolean(selectedChannel?.id === selectedChannelId && selectedChannel
    && (selectedChannel.defaultModel === model || selectedChannel.models.includes(model)));
  const unitCreditCost = isGif ? gifQuote?.total ?? null : hasValidBuiltInModel ? selectedChannel?.creditCost ?? null : null;
  const totalCreditCost = calculateGenerationCost({
    providerMode,
    builtInCreditCost: unitCreditCost ?? 0,
    count: outputCount,
  });

  // 实时解析放大查看器的权威地址与可用性（遵循 state-management.md §5.4）
  const activeZoom = useMemo(() => {
    if (!zoomState) return null;
    if (zoomState.recordId && zoomState.imageId) {
      const record = records.find((item) => item.id === zoomState.recordId) ?? getJob(zoomState.recordId);
      const image = record?.images.find((item) => item.id === zoomState.imageId);
      if (image) {
        if (!isImageAvailable(image.availability)) return null;
        return { src: image.url, meta: zoomState.meta };
      }
    }
    return { src: zoomState.url, meta: zoomState.meta };
  }, [getJob, records, zoomState]);

  function getCustomProviderSubmitPayload(): CustomProviderSubmitResult {
    const apiKey = customProvider.apiKey.trim();
    const baseUrl = customProvider.baseUrl.trim();
    const label = customProvider.label.trim() || "我的 API";
    const customModel = customProvider.model.trim();

    if (!baseUrl) return { error: "请输入第三方 Base URL", payload: null };
    try {
      new URL(baseUrl);
    } catch {
      return { error: "请输入正确的第三方 Base URL", payload: null };
    }
    if (!customModel) return { error: "请输入第三方模型名", payload: null };
    if (!apiKey && !savedProviderConfigured) return { error: "请输入第三方 API Key", payload: null };
    if (!apiKey) {
      if (savedProvider?.baseUrl && baseUrl !== savedProvider.baseUrl) {
        return { error: "修改 Base URL 时请重新输入 API Key", payload: null };
      }
      return { payload: null };
    }

    return {
      payload: {
        apiKey,
        baseUrl,
        label,
        model: customModel,
        models: [...customProvider.models],
        remember: customProvider.remember,
      },
    };
  }

  async function handleProbeCustomProviderModels() {
    providerProbeRef.current?.controller.abort();
    const baseUrl = customProvider.baseUrl.trim();
    if (!baseUrl) {
      setCustomProviderProbeMessage("请先填写 Base URL");
      return;
    }

    const request = beginRequest();
    if (!request) return;
    providerProbeRef.current = request;
    setCustomProviderProbePending(true);
    setCustomProviderProbeMessage(null);
    try {
      const response = await fetch("/api/provider-models/probe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          apiKey: customProvider.apiKey.trim() || undefined,
          baseUrl,
        }),
        signal: request.controller.signal,
      });
      if (!request.isCurrent()) return;
      const result = (await response.json()) as {
        data?: { models?: Array<{ id: string } | string> };
        error?: string;
      };
      if (!request.isCurrent()) return;
      if (!response.ok) {
        setCustomProviderProbeMessage(result.error || "模型拉取失败，请手动填写模型名");
        return;
      }

      const nextModels = (result.data?.models ?? [])
        .map((item) => (typeof item === "string" ? item : item.id))
        .filter((item) => item.trim().length > 0);
      if (nextModels.length === 0) {
        setCustomProviderProbeMessage("未拉取到模型，请手动填写模型名");
        return;
      }

      setCustomProvider((current) => ({
        ...current,
        model: current.model && nextModels.includes(current.model) ? current.model : nextModels[0],
        models: nextModels,
      }));
      setCustomProviderProbeMessage(`已拉取 ${nextModels.length} 个模型`);
    } catch (err) {
      if (request.isCurrent()) {
        setCustomProviderProbeMessage(err instanceof Error ? err.message : "模型拉取失败，请手动填写模型名");
      }
    } finally {
      if (request.isCurrent()) setCustomProviderProbePending(false);
      if (providerProbeRef.current === request) providerProbeRef.current = null;
      request.finish();
    }
  }

  function handleChangeCustomProvider(next: CustomProviderDraft) {
    providerProbeRef.current?.controller.abort();
    providerProbeRef.current = null;
    setCustomProviderProbePending(false);
    setCustomProvider(next);
  }

  function handleChannelChange(newChannelId: string) {
    setSelectedChannelId(newChannelId);
    setGifFrames(null);
    const ch = channels.find((item) => item.id === newChannelId);
    if (ch && !ch.models.includes(model)) {
      setModel(ch.defaultModel);
    }
  }

  function handleReferenceFiles(files: File[] | FileList | null) {
    const result = addFiles(files);
    if (result === "empty") return;
    setClipboardNotice(null);
    if (result === "exceeded") {
      setError(`最多上传 ${MAX_REFERENCE_IMAGES} 张参考图`);
    } else {
      setError(null);
    }
  }

  function handleAddToReference(url: string): { ok: true } | { ok: false; reason: string } {
    const result = addUrl(url);
    if (result !== "ok") {
      const reason = result === "exceeded" ? `最多上传 ${MAX_REFERENCE_IMAGES} 张参考图` : "该图片不可用";
      setError(reason);
      return { ok: false, reason };
    }
    setError(null);
    setClipboardNotice(null);
    return { ok: true };
  }

  function handleGoToEdit() {
    setMobileTab("workbench");
    requestAnimationFrame(() => promptTextareaRef.current?.focus());
  }

  function markSubmissionUncertain() {
    uncertainSubmission.current = true;
    setSubmissionReview("needed");
    setError(null);
    router.refresh();
  }

  async function handleReviewSubmission() {
    if (submissionReview === "checking") return;
    const request = beginRequest();
    if (!request) return;
    setSubmissionReview("checking");
    try {
      const ok = await refreshRecent();
      if (request.isCurrent()) {
        setSubmissionReview(ok ? "reviewed" : "failed");
        if (ok) router.refresh();
      }
    } finally {
      request.finish();
    }
  }

  function acknowledgeReviewedSubmission() {
    if (submissionReview !== "reviewed") return;
    uncertainSubmission.current = false;
    setSubmissionReview(null);
  }

  function handlePaste(event: ClipboardEvent) {
    const items = event.clipboardData?.items;
    if (!items) return;
    const files: File[] = [];
    for (let index = 0; index < items.length; index += 1) {
      if (items[index].type.startsWith("image/")) {
        const file = items[index].getAsFile();
        if (file) files.push(file);
      }
    }
    if (files.length > 0) {
      handleReferenceFiles(files);
      event.preventDefault();
    }
  }

  async function handleReadClipboard() {
    setClipboardNotice(null);
    if (typeof navigator === "undefined" || !navigator.clipboard || typeof navigator.clipboard.read !== "function") {
      setClipboardNotice("当前浏览器不支持一键读取剪贴板，请直接按 Ctrl+V 粘贴图片");
      return;
    }
    try {
      const clipboardItems = await navigator.clipboard.read();
      const imageFiles: File[] = [];
      for (const item of clipboardItems) {
        const imageType = item.types.find((type) => type.startsWith("image/"));
        if (!imageType) continue;
        const blob = await item.getType(imageType);
        const ext = imageType.split("/")[1]?.replace(/[^a-z0-9]/gi, "") || "png";
        imageFiles.push(new File([blob], `clipboard-${Date.now()}.${ext}`, { type: imageType }));
      }
      if (imageFiles.length === 0) {
        setClipboardNotice("剪贴板中未检测到图片，可复制图片后重试或直接拖入");
        return;
      }
      handleReferenceFiles(imageFiles);
    } catch {
      setClipboardNotice("浏览器未授权读取剪贴板，请直接按 Ctrl+V 粘贴图片");
    }
  }

  async function submitSnapshot(snapshot: GenerateSnapshot, retryId?: string) {
    if (submitPendingRef.current || uncertainSubmission.current) return;
    const quote = snapshot.gifQuote;
    if (snapshot.outputFormat === "gif" && (!quote || snapshot.count !== 1)) {
      setError(GIF_UNAVAILABLE);
      return;
    }
    if (quote && typeof globalThis.crypto?.randomUUID !== "function") {
      setError("无法安全创建 GIF 请求标识，请通过 HTTPS 访问或更新浏览器。");
      return;
    }
    const request = beginRequest();
    if (!request) return;

    submitPendingRef.current = true;
    const snapshotChannel = channels.find((item) => item.id === snapshot.selectedChannelId);
    const snapshotCost = quote?.total ?? calculateGenerationCost({
      providerMode: snapshot.providerMode, builtInCreditCost: snapshotChannel?.creditCost ?? 0, count: snapshot.count,
    });
    setSubmission({
      retryId,
      count: snapshot.count,
      chargeLabel: snapshot.providerMode === "custom" ? "本站免积分" : `${snapshotCost} 积分`,
    });
    setError(null);

    const gifKey = quote ? gifIntentKey(snapshot, quote, retryId) : null;
    let submitted = false;
    try {
      const gifRequest = quote && gifKey ? {
        gifQuotedCredits: quote.total,
        gifQuotedFrameCount: quote.frames,
        gifFrameDurationMs: quote.frameDurationMs,
        gifRequestId: unresolvedGifs.current.get(gifKey) ?? crypto.randomUUID(),
      } : null;
      if (gifRequest && gifKey) unresolvedGifs.current.set(gifKey, gifRequest.gifRequestId);
      submitted = true;
      const response = snapshot.generationType === "image_to_image"
        ? await fetch("/api/generate", {
            method: "POST",
            signal: request.controller.signal,
            body: (() => {
              const formData = new FormData();
              formData.append("generationType", "image_to_image");
              formData.append("count", String(snapshot.count));
              formData.append("model", snapshot.model);
              formData.append("moderation", snapshot.moderation);
              if (gifRequest) {
                for (const [key, value] of Object.entries(gifRequest)) formData.append(key, String(value));
              } else if (snapshot.outputFormat !== "png") {
                formData.append("outputCompression", String(snapshot.outputCompression));
              }
              formData.append("outputFormat", snapshot.outputFormat);
              formData.append("prompt", snapshot.prompt);
              formData.append("providerMode", snapshot.providerMode);
              formData.append("quality", snapshot.quality);
              formData.append("size", snapshot.size);
              if (snapshot.providerMode === "built_in" && snapshot.selectedChannelId) {
                formData.append("channelId", snapshot.selectedChannelId);
              }
              if (snapshot.providerMode === "custom") {
                formData.append("customBaseUrl", snapshot.customProviderBaseUrl);
                formData.append("customModel", snapshot.model);
                formData.append("customLabel", snapshot.customProviderLabel);
                formData.append("rememberProvider", String(snapshot.customProviderRemember));
                if (snapshot.customProvider) {
                  formData.append("customApiKey", snapshot.customProvider.apiKey);
                  formData.append("customModels", JSON.stringify(snapshot.customProviderModels));
                }
              }
              const sourceOrder: string[] = [];
              snapshot.referenceImages.forEach((refImage) => {
                if (refImage.sourceUrl) {
                  sourceOrder.push("url");
                  formData.append("referenceImageUrls", refImage.sourceUrl);
                } else if (refImage.file) {
                  sourceOrder.push("file");
                  formData.append("referenceImages", refImage.file);
                }
              });
              if (sourceOrder.includes("url") && sourceOrder.includes("file")) formData.set("referenceOrder", sourceOrder.join(","));
              if (snapshot.challenge.token) {
                formData.append("turnstileToken", snapshot.challenge.token);
              }
              return formData;
            })(),
          })
        : await fetch("/api/generate", {
            method: "POST",
            signal: request.controller.signal,
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              channelId: snapshot.providerMode === "built_in" ? snapshot.selectedChannelId : undefined,
              count: snapshot.count,
              customProvider: snapshot.customProvider,
              generationType: "text_to_image",
              moderation: snapshot.moderation,
              model: snapshot.model,
              negativePrompt: snapshot.negativePrompt || null,
              ...(gifRequest ?? { outputCompression: snapshot.outputFormat === "png" ? null : snapshot.outputCompression }),
              outputFormat: snapshot.outputFormat,
              prompt: snapshot.prompt,
              providerMode: snapshot.providerMode,
              quality: snapshot.quality,
              size: snapshot.size,
              turnstileToken: snapshot.challenge.token || undefined,
            }),
          });

      if (!request.isCurrent()) return;
      const result = (await response.json().catch(() => null)) as {
        code?: string;
        data?: { generation?: unknown };
        error?: unknown;
      } | null;
      if (!request.isCurrent()) return;

      if (!response.ok) {
        if (gifKey && response.status === 409 && result?.code === "GIF_REQUEST_CONFLICT") {
          unresolvedGifs.current.delete(gifKey);
          setError("原 GIF 请求已有记录，请先核对生成历史。再次提交将按新任务计费。");
          router.refresh();
          return;
        }
        if (gifKey && response.status === 409 && result?.code === "GIF_QUOTE_CHANGED") {
          unresolvedGifs.current.delete(gifKey);
          setError("GIF 报价或可用模型已变化，请核对更新后的价格和设置，再次确认生成。");
          router.refresh();
          return;
        }
        // 服务端未给出明确客户端拒绝回执时，不推断这次请求一定没有创建任务。
        if (!gifKey && (response.status >= 500 || response.status === 408 || !result)) markSubmissionUncertain();
        else setError(typeof result?.error === "string" && result.error ? result.error : "生成失败，请稍后再试");
        return;
      }
      const generation = result?.data?.generation;
      if (!isGenerationItem(generation)) {
        if (!gifKey) markSubmissionUncertain();
        else setError("尚未确认 GIF 提交结果。请先查看生成记录；用相同参数重试将核对原请求。");
        return;
      }

      if (gifKey) unresolvedGifs.current.delete(gifKey);
      knownStatusesRef.current.set(generation.id, generation.status);
      const canonical = registerWorkbench(generation);
      registeredJobsRef.current.set(canonical.id, canonical);
      prependRecord(canonical);
      setMobileTab("result");
      router.refresh();
    } catch {
      if (request.isCurrent()) {
        if (gifKey) setError("尚未确认 GIF 提交结果。请先查看生成记录；用相同参数重试将核对原请求。");
        else if (submitted) markSubmissionUncertain();
        else setError("生成失败，请稍后再试");
      }
    } finally {
      if (
        request.isCurrent()
        && submitted
        && snapshot.needsTurnstile
        && challengeRef.current.revision === snapshot.challenge.revision
      ) {
        clearChallenge();
        turnstileWidgetRef.current?.reset();
      }
      submitPendingRef.current = false;
      if (request.isCurrent()) setSubmission(null);
      request.finish();
    }
  }

  function handleSubmit() {
    if (submitPendingRef.current || uncertainSubmission.current || missingReferences > 0 || pendingDraftAction) return;
    if (isGif && !gifQuote) return;
    if (providerMode === "built_in" && !hasValidBuiltInModel) {
      setError("请选择可用的平台模型和渠道。");
      return;
    }
    if (!currentUser) {
      router.push("/login");
      return;
    }
    setError(null);
    if (needsTurnstile && !challengeRef.current.token) {
      setError("请先完成人机验证");
      return;
    }
    if (prompt.trim().length < 2) {
      setError("提示词至少 2 个字符");
      return;
    }
    const customResult = providerMode === "custom"
      ? getCustomProviderSubmitPayload()
      : { payload: null };
    if (customResult.error) {
      setError(customResult.error);
      return;
    }

    const alignedSize = sizeState.alignMultiple16 ? applyDimensionAlignment(sizeState) : sizeState;
    if (alignedSize !== sizeState) setSizeState(alignedSize);

    const autoGenerationType = referenceImages.length > 0 ? "image_to_image" : "text_to_image";
    const snapshot: GenerateSnapshot = {
      challenge: { ...challengeRef.current },
      needsTurnstile,
      count: outputCount,
      gifQuote: isGif ? gifQuote : null,
      customProvider: customResult.payload,
      generationType: autoGenerationType,
      model: activeModel,
      moderation,
      negativePrompt,
      outputCompression,
      outputFormat,
      prompt: prompt.trim(),
      providerMode,
      quality,
      referenceImages: referenceImages.map((image) => ({ ...image })),
      customProviderBaseUrl: customProvider.baseUrl.trim(),
      customProviderLabel: customProvider.label.trim() || "我的 API",
      customProviderModels: [...customProvider.models],
      customProviderRemember: customProvider.remember,
      selectedChannelId: selectedChannel?.id ?? null,
      size: alignedSize.size,
    };

    void submitSnapshot(snapshot);
  }

  function handleRetryGeneration(target: GenerationItem) {
    if (target.status === "pending" || submitPendingRef.current || uncertainSubmission.current) return;
    if (!currentUser) {
      router.push("/login");
      return;
    }
    setError(null);
    const { plan, reason } = getWorkbenchRetryPlan(target, channels, providerMode, selectedChannelId);
    if (!plan) {
      setError(reason ?? "请先复用参数并检查设置。");
      return;
    }
    if (needsTurnstile && !challengeRef.current.token) {
      setError("请先完成人机验证");
      return;
    }
    const retryQuote = getGifHistoryQuote(target, channels, providerMode);
    const availableSources = getGenerationSourceImageUrls(target);
    const config = toReusableGenerationConfig(target, channels.map((ch) => ch.id));
    const retryGenerationType = availableSources.length > 0 ? "image_to_image" : "text_to_image";

    const snapshot: GenerateSnapshot = {
      challenge: { ...challengeRef.current },
      needsTurnstile,
      count: config.count,
      gifQuote: retryQuote,
      customProvider: null,
      generationType: retryGenerationType,
      model: plan.model,
      moderation: config.moderation,
      negativePrompt: config.negativePrompt,
      outputCompression: config.outputCompression,
      outputFormat: config.outputFormat,
      prompt: config.prompt,
      providerMode,
      quality: config.quality,
      referenceImages: availableSources.map((url, index) => ({
        id: `retry_${index}_${url}`,
        file: null,
        previewUrl: url,
        sourceUrl: url,
      })),
      customProviderBaseUrl: customProvider.baseUrl.trim(),
      customProviderLabel: customProvider.label.trim() || "我的 API",
      customProviderModels: [...customProvider.models],
      customProviderRemember: customProvider.remember,
      selectedChannelId: plan.channelId,
      size: config.size,
    };

    void submitSnapshot(snapshot, target.id);
  }

  async function handleCancelGeneration(target: GenerationItem) {
    const { id } = target;
    const { cancelling } = runtimeRef.current;
    if (cancelling.has(id) || getGenerationDisplayStatus(getJob(id) ?? target) !== "pending") return;
    const request = beginRequest();
    if (!request) return;
    // 同步防止重复请求。切换到另一条记录时仍能独立取消，错误也只回到原记录。
    cancelling.add(id);
    setCancellingIds(new Set(cancelling));
    clearCancelError(id);
    let message: string | null = null;
    try {
      const response = await fetch(`/api/me/generations/${encodeURIComponent(id)}`, {
        method: "DELETE",
        signal: request.controller.signal,
      });
      if (!request.isCurrent()) return;
      const result = (await response.json().catch(() => null)) as {
        data?: { generation?: unknown };
        error?: unknown;
      } | null;
      if (!request.isCurrent()) return;
      if (!response.ok) {
        message = typeof result?.error === "string" && result.error ? result.error : "取消生成失败，请稍后再试";
        return;
      }
      const updated = result?.data?.generation;
      if (!isGenerationItem(updated) || updated.id !== id) {
        message = "服务端返回的任务状态不正确，请稍后再试";
        return;
      }
      updateJob(updated);
    } catch {
      message = "取消生成失败，请稍后再试";
    } finally {
      if (request.isCurrent()) {
        cancelling.delete(id);
        setCancellingIds(new Set(cancelling));
        const reason = message;
        if (reason && getJob(id)?.status === "pending") {
          setCancelErrors((current) => new Map(current).set(id, reason));
        }
      }
      request.finish();
    }
  }

  function handleReuseConfig(generation: GenerationItem) {
    if (generation.outputFormat === "gif" && !getGifHistoryQuote(generation, channels, "built_in")) {
      setError("原 GIF 渠道或模型不可用，请检查内置渠道设置。未更改当前草稿。");
      return;
    }
    if (hasDraft) {
      setPendingDraftAction({ recordId: generation.id });
      setMobileTab("workbench");
      return;
    }
    applyReuseConfig(generation);
  }

  function applyReuseConfig(generation: GenerationItem) {
    const config = toReusableGenerationConfig(generation, channels.map((ch) => ch.id));
    const targetChannel = config.channelId
      ? channels.find((ch) => ch.id === config.channelId) ?? null
      : selectedChannel;
    const nextChannelId = targetChannel?.id ?? selectedChannelId ?? channels[0]?.id ?? null;
    const nextModels = targetChannel?.models ?? selectedChannel?.models ?? [];
    const nextModel = nextModels.length === 0 || nextModels.includes(config.model) || targetChannel?.defaultModel === config.model
      ? config.model
      : targetChannel?.defaultModel ?? selectedChannel?.defaultModel ?? config.model;

    setPrompt(config.prompt);
    setProviderMode(generation.providerMode);
    if (generation.providerMode === "custom") {
      setCustomProvider((current) => ({ ...current, model: config.model }));
    }
    setNegativePrompt(config.negativePrompt);
    setCount(config.count);
    setSizeState(deriveSizeControlState(config.size, sizeState.alignMultiple16));
    setQuality(config.quality);
    setOutputFormat(config.outputFormat);
    setGifFrames(generation.gifFrameCount ?? null);
    setGifFrameDurationMs(generation.gifFrameDurationMs ?? null);
    setOutputCompression(config.outputCompression);
    setModeration(config.moderation);
    setModel(nextModel);
    if (nextChannelId) setSelectedChannelId(nextChannelId);
    clearReferenceImages();
    const unavailableCount = generation.unavailableSourceCount ?? 0;
    setRequiredReferences(generation.generationType === "image_to_image" && (!config.sourceImageUrls.length || unavailableCount > 0)
      ? Math.max(1, config.sourceImageUrls.length + unavailableCount) : 0);
    setReferenceImages(() =>
      config.sourceImageUrls.map((url, index) => ({
        file: null,
        id: `${Date.now()}_reuse_${index}_${Math.random().toString(36).slice(2, 8)}`,
        previewUrl: url,
        sourceUrl: url,
      })),
    );
    setError(null);
    if (generation.generationType === "image_to_image" && config.sourceImageUrls.length === 0) {
      setClipboardNotice("原记录的参考图已清理或不可用，已为你回填提示词与其余参数");
    } else if ((generation.unavailableSourceCount ?? 0) > 0) {
      setClipboardNotice(`已保留可用参考图和参数，还有 ${generation.unavailableSourceCount} 张参考图不可用，请补齐后再生成。`);
    } else if (generation.providerMode === "built_in" && generation.providerChannelId && !config.channelId) {
      setClipboardNotice("原渠道不可用，请核对当前渠道和模型后再生成。");
    } else {
      setClipboardNotice(null);
    }
    handleGoToEdit();
  }

  function handleNewDraft() {
    setHistoryDrawerOpen(false);
    setMobileTab("workbench");
    if (prompt.trim() || negativePrompt.trim() || referenceImages.length || requiredReferences) {
      setPendingDraftAction({ recordId: null });
      return;
    }
    applyNewDraft();
  }

  function confirmDraftAction() {
    if (!pendingDraftAction) return;
    if (pendingDraftAction.recordId === null) applyNewDraft();
    else {
      const record = records.find((item) => item.id === pendingDraftAction.recordId);
      if (record) applyReuseConfig(record);
      else setError("原记录已不可用，当前草稿未替换。");
    }
    setPendingDraftAction(null);
  }

  function applyNewDraft() {
    setPrompt("");
    setNegativePrompt("");
    setRequiredReferences(0);
    clearReferenceImages();
    setError(null);
    setClipboardNotice(null);
    setHistoryDrawerOpen(false);
    setMobileTab("workbench");
    requestAnimationFrame(() => promptTextareaRef.current?.focus());
  }

  function handleSelectRecord(id: string) {
    historyMotion.prepareSwitch(id);
    selectRecord(id);
    if (tabbed) historyReturnRef.current = resultTabRef.current;
    setHistoryDrawerOpen(false);
    setMobileTab("result");
  }

  async function handleDownload(url: string) {
    const request = beginRequest();
    if (!request) return;
    let blobUrl: string | null = null;
    try {
      const local = url.startsWith("blob:") || /^data:image\/(gif|png|jpeg|webp);base64,/i.test(url);
      const proxyUrl = local ? url : `/api/proxy-image?url=${encodeURIComponent(url)}`;
      const response = await fetch(proxyUrl, { signal: request.controller.signal });
      if (!request.isCurrent()) return;
      if (!response.ok || !response.headers.get("content-type")?.startsWith("image/")) {
        throw new Error("图片下载失败");
      }
      const blob = await response.blob();
      if (!request.isCurrent()) return;
      blobUrl = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = blobUrl;
      anchor.download = imageDownloadName(url, blob.type || response.headers.get("content-type"), "narra-image");
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
    } catch {
      if (request.isCurrent()) window.open(url, "_blank", "noopener,noreferrer");
    } finally {
      if (blobUrl) URL.revokeObjectURL(blobUrl);
      request.finish();
    }
  }

  function handleZoomImage(
    url: string,
    meta?: { dimensionLabel?: string; ratioLabel?: string; recordId?: string; imageId?: string; trigger?: HTMLElement },
  ) {
    setZoomState({
      url,
      meta: meta ? { dimensionLabel: meta.dimensionLabel, ratioLabel: meta.ratioLabel } : undefined,
      recordId: meta?.recordId,
      imageId: meta?.imageId,
      trigger: meta?.trigger,
    });
  }

  function handleModeChange(next: StudioMode) {
    canvasViewer.close();
    changeMode(next);
  }

  function openCanvasProviderSettings(target: CanvasNodeTarget) {
    if (canvasReadOnly || canvasSnapshot.activeCanvasId !== target.canvasId) return;
    const node = canvasSnapshot.active?.scene.nodes.find((item) => item.id === target.nodeId);
    if (node?.kind === "generation") canvasRuntime.openProviderSettings(target, node.parameters);
  }

  const pendingCount = records.filter((item) => item.status === "pending").length;

  return (
    <div className="relative flex h-full w-full flex-col overflow-hidden bg-[var(--surface)]">
      {remixOffer && (
        <GalleryRemixNotice
          key={remixOffer.id}
          offer={remixOffer}
          hasDraft={hasDraft}
          fromCanvas={mode === "canvas"}
          onApply={(text) => {
            if (mode === "canvas") handleModeChange("conversation");
            setPrompt(text);
            setMobileTab("workbench");
            requestAnimationFrame(() => promptTextareaRef.current?.focus());
          }}
        />
      )}
      {canvasEnabled && <StudioModeSwitch mode={mode} onChange={handleModeChange} />}

      {submissionReview && (
        <section aria-label="核对提交" className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-amber-200 bg-amber-50 px-4 py-3 text-sm text-[var(--ink)]">
          <div role="status">
            {submissionReview === "reviewed" ? "已加载最新记录。先确认这次任务是否已存在，再恢复提交。" : submissionReview === "failed" ? "未能加载最新记录，请稍后再核对。" : "提交回执未确认。为避免重复扣费，请先核对生成记录。"}
          </div>
          {submissionReview === "reviewed" ? (
            <button type="button" className="rounded-lg border border-amber-400 px-3 py-2 font-medium" onClick={acknowledgeReviewedSubmission}>已核对，恢复提交</button>
          ) : (
            <button type="button" disabled={submissionReview === "checking"} className="rounded-lg border border-amber-400 px-3 py-2 font-medium disabled:opacity-50" onClick={() => { void handleReviewSubmission(); }}>
              {submissionReview === "checking" ? "正在核对…" : "核对最新记录"}
            </button>
          )}
        </section>
      )}
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        {mode === "canvas" ? (
          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            {canvasViewer.error && <Alert onDismiss={canvasViewer.dismissError}>{canvasViewer.error}</Alert>}
            <CanvasLazyPane
              snapshot={canvasSnapshot}
              controller={canvasController}
              channels={channels}
              editor={canvasEditor}
              touchPresentation={touchPresentation}
              onViewImage={canvasViewer.open}
              onDownloadImage={(target) => { void canvasViewer.download(target, handleDownload); }}
              onOpenProviderSettings={openCanvasProviderSettings}
              onReturnToChat={() => handleModeChange("conversation")}
            />
            <ImageZoomModal
              src={canvasViewer.image?.src ?? null}
              meta={canvasViewer.image?.meta}
              onClose={canvasViewer.close}
              onDownload={() => { void canvasViewer.downloadCurrent(handleDownload); }}
            />
            {canvasRuntime.dialog && (
              <CanvasRuntimeDialog
                key={canvasRuntime.dialog.id}
                {...canvasRuntime}
                dialog={canvasRuntime.dialog}
              />
            )}
          </div>
        ) : (
          <div className="flex h-full min-h-0 w-full flex-col overflow-hidden lg:flex-row">
            {/* 平板/手机顶部切换栏 */}
            <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--line)]/80 bg-[#fffaf2]/90 px-3 py-2 backdrop-blur-md lg:hidden">
              <button
                type="button"
                aria-label="打开生成记录"
                aria-expanded={historyDrawerOpen}
                aria-haspopup="dialog"
                onClick={(event) => {
                  historyReturnRef.current = event.currentTarget;
                  setHistoryDrawerOpen(true);
                }}
                className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-xl border border-[var(--line)] bg-white px-2.5 py-1.5 text-xs font-semibold text-[var(--ink)] shadow-2xs"
              >
                <StudioGlyph mark="history" className="size-3.5 text-[var(--accent)]" />
                记录 ({records.length})
              </button>

              <div role="tablist" aria-label="工作台视图" className="inline-flex rounded-xl border border-[var(--line)] bg-[#f4ebde] p-0.5">
                <button
                  type="button"
                  role="tab"
                  aria-selected={mobileTab === "workbench"}
                  onClick={() => setMobileTab("workbench")}
                  className={cn(
                    "inline-flex min-h-11 cursor-pointer items-center gap-1 rounded-lg px-3 py-1 text-xs font-semibold transition",
                    mobileTab === "workbench" ? "bg-white text-[var(--ink)] shadow-2xs" : "text-[var(--ink-soft)]",
                  )}
                >
                  <SlidersHorizontal aria-hidden className="size-3.5" />
                  工作台
                </button>
                <button
                  type="button"
                  role="tab"
                  ref={resultTabRef}
                  aria-selected={mobileTab === "result"}
                  onClick={() => setMobileTab("result")}
                  className={cn(
                    "inline-flex min-h-11 cursor-pointer items-center gap-1 rounded-lg px-3 py-1 text-xs font-semibold transition",
                    mobileTab === "result" ? "bg-white text-[var(--ink)] shadow-2xs" : "text-[var(--ink-soft)]",
                  )}
                >
                  <ImageIcon aria-hidden className="size-3.5" />
                  结果
                  {pendingCount > 0 && (
                    <span aria-hidden className="size-1.5 rounded-full bg-[var(--accent)]" />
                  )}
                </button>
              </div>
            </div>

            {/* 重试或切到结果页后，提交错误仍须可见；一次只挂载一个提示。 */}
            {composerHidden && error && (
              <Alert onDismiss={() => setError(null)} className="mx-4 mt-3 shrink-0 px-3 py-2 text-xs [overflow-wrap:anywhere]">
                {error}
              </Alert>
            )}

            {/* 左栏：生成记录 */}
            <WorkbenchHistoryRail
              records={records}
              inert={tabbed && !historyDrawerOpen}
              cancellingIds={cancellingIds}
              selectedId={selectedId}
              markerRef={historyMotion.markerRef}
              checkedIds={checkedIds}
              allChecked={allChecked}
              hasMore={hasMore}
              loadingMore={loadingMore}
              loadError={loadError}
              hiding={hiding}
              notice={historyNotice}
              open={historyDrawerOpen}
              returnFocus={historyReturnRef}
              onClose={() => setHistoryDrawerOpen(false)}
              onNewDraft={handleNewDraft}
              onSelectRecord={handleSelectRecord}
              onToggleCheck={toggleCheck}
              onToggleSelectAll={toggleSelectAll}
              onDeleteSelected={() => { void hideRecords([...checkedIds]); }}
              onDeleteSingle={(id) => { void hideRecords([id]); }}
              onLoadMore={() => { void loadMore(); }}
              onDismissNotice={dismissHistoryNotice}
            />

            {/* 中栏：生图工作台 */}
            <WorkbenchComposer
              ref={promptTextareaRef}
              className={cn(mobileTab === "workbench" ? "flex" : "hidden lg:flex")}
              prompt={prompt}
              onChangePrompt={setPrompt}
              onPaste={handlePaste}
              onKeyDownSubmit={handleSubmit}
              referenceImages={referenceImages}
              onPickFiles={handleReferenceFiles}
              onPickImageUrl={handleAddToReference}
              onReadClipboard={() => { void handleReadClipboard(); }}
              clipboardNotice={clipboardNotice}
              onDismissClipboardNotice={() => setClipboardNotice(null)}
              onRemoveReference={removeImage}
              removedReferencePosition={removedPosition}
              onUndoRemoveReference={undoRemove}
              onMoveReference={moveImage}
              onReorderReference={reorderImage}
              onClearReferences={clearReferenceImages}
              missingReferences={missingReferences}
              onAbandonMissingReferences={() => { setRequiredReferences(0); clearReferenceImages(); setClipboardNotice(null); }}
              draftReplacement={pendingDraftAction ? {
                label: pendingDraftAction.recordId ? "复用参数将替换当前草稿。" : "新建将清空当前提示词和参考图。",
                onConfirm: confirmDraftAction,
                onCancel: () => { setPendingDraftAction(null); handleGoToEdit(); },
              } : undefined}
              onOpenPromptLibrary={() => setPromptPickerOpen(true)}
              onOpenMyWorks={(event) => setWorksTrigger(event.currentTarget)}
              providerMode={providerMode}
              onChangeProviderMode={setProviderMode}
              channels={channels}
              selectedChannelId={selectedChannelId}
              onChangeChannel={handleChannelChange}
              modelOptions={modelOptions}
              model={model}
              onChangeModel={setModel}
              customProvider={customProvider}
              onChangeCustomProvider={handleChangeCustomProvider}
              customModelOptions={customModelOptions}
              savedProviderConfigured={savedProviderConfigured}
              onProbeCustomProviderModels={() => { void handleProbeCustomProviderModels(); }}
              customProviderProbePending={customProviderProbePending}
              customProviderProbeMessage={customProviderProbeMessage}
              quality={quality}
              onChangeQuality={setQuality}
              sizeState={sizeState}
              onChangeResolution={(tier: ResolutionOptionValue) => setSizeState((current) => selectResolutionTier(current, tier))}
              onChangeAspectRatio={(ratio: AspectRatioPreset) => setSizeState((current) => selectAspectRatio(current, ratio))}
              onChangeDimensions={(w, h) => setSizeState((current) => updateDimensionInputs(current, w, h))}
              onBlurDimensions={() => setSizeState((current) => applyDimensionAlignment(current))}
              onSwapDimensions={() => setSizeState((current) => swapDimensions(current))}
              onToggleAlignMultiple16={(enabled) => setSizeState((current) => toggleAlignMultiple16(current, enabled))}
              count={outputCount}
              gifQuote={gifQuote}
              onChangeGifFrames={setGifFrames}
              onChangeGifFrameDurationMs={setGifFrameDurationMs}
              onChangeCount={setCount}
              unitCreditCost={unitCreditCost}
              totalCreditCost={totalCreditCost}
              outputFormat={outputFormat}
              onChangeOutputFormat={setOutputFormat}
              outputCompression={outputCompression}
              onChangeOutputCompression={setOutputCompression}
              moderation={moderation}
              onChangeModeration={setModeration}
              negativePrompt={negativePrompt}
              onChangeNegativePrompt={setNegativePrompt}
              isPending={isPending}
              pendingCharge={submission ? submission.chargeLabel : null}
              canSubmit={Boolean(prompt.trim().length >= 2 && (!needsTurnstile || turnstileToken)
                && (!isGif || gifQuote) && !submissionReview && missingReferences === 0
                && !pendingDraftAction && (providerMode === "custom" || hasValidBuiltInModel))}
              error={composerHidden ? null : error}
              onDismissError={() => setError(null)}
              onSubmit={handleSubmit}
              turnstileSlot={
                needsTurnstile && turnstile?.siteKey ? (
                  <TurnstileWidget
                    ref={turnstileWidgetRef}
                    siteKey={turnstile.siteKey}
                    onVerify={updateChallenge}
                    onExpire={clearChallenge}
                    onError={clearChallenge}
                  />
                ) : undefined
              }
            />

            {/* 右栏：生成结果 */}
            <WorkbenchResultStage
              panelVisible={!tabbed || mobileTab === "result"}
              className={cn(mobileTab === "result" ? "flex" : "hidden lg:flex")}
              record={selectedRecord}
              gifRetryQuote={selectedRecord ? getGifHistoryQuote(selectedRecord, channels, providerMode) : null}
              retryQuote={retry.plan?.quote ?? null}
              retryUnavailableReason={submissionReview ? "请先核对尚未确认的提交。" : retry.reason}
              groupRef={historyMotion.groupRef}
              retrying={selectedRecord !== null && submission?.retryId === selectedRecord.id}
              submissionPending={isPending}
              cancelling={selectedRecord !== null && cancellingIds.has(selectedRecord.id)}
              cancelError={selectedRecord?.status === "pending" ? cancelErrors.get(selectedRecord.id) : null}
              onZoom={handleZoomImage}
              onDownload={(url) => { void handleDownload(url); }}
              onAddToReference={handleAddToReference}
              onGoToEdit={handleGoToEdit}
              onReuseConfig={handleReuseConfig}
              onRetry={handleRetryGeneration}
              onCancel={(target) => { void handleCancelGeneration(target); }}
            />

            <ImageZoomModal
              src={activeZoom?.src ?? null}
              meta={activeZoom?.meta}
              onClose={() => setZoomState(null)}
              onDownload={(url) => { void handleDownload(url); }}
              onUseForEdit={handleAddToReference}
              onGoToEdit={handleGoToEdit}
              returnFocus={zoomState?.trigger}
              focusFallback={resultTabRef}
            />

            <PromptPickerModal
              open={promptPickerOpen}
              onClose={() => setPromptPickerOpen(false)}
              onPickPrompt={(text) => {
                setPrompt(text);
                requestAnimationFrame(() => promptTextareaRef.current?.focus());
              }}
            />

            {worksTrigger && (
              <WorksPickerModal
                trigger={worksTrigger}
                onClose={() => setWorksTrigger(null)}
                onAddReference={handleAddToReference}
                onPickPrompt={(text) => {
                  setPrompt(text);
                  requestAnimationFrame(() => promptTextareaRef.current?.focus());
                }}
              />
            )}
          </div>
        )}
      </div>
    </div>
  );
}
