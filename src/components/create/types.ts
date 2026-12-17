// 创作台共享类型：从 generator-studio 拆出，方便子组件与 hooks 共用。
import type {
  GenerationModeration,
  GenerationOutputFormat,
  GenerationQuality,
  GenerationSizeToken,
  GenerationType,
  ImageAvailability,
  ProviderMode,
} from "@/lib/types";

export type ViewerUser = {
  credits: number;
  role: "user" | "admin";
} | null;

export type GenerationImage = {
  availability?: ImageAvailability;
  actualHeight?: number | null;
  actualSize?: string | null;
  actualWidth?: number | null;
  id: string;
  url: string;
};

export type GenerationVideo = {
  id: string;
  url: string;
  posterUrl?: string | null;
  width?: number | null;
  height?: number | null;
  durationSeconds?: number | null;
};

export type GenerationItem = {
  cancelRequestedAt?: string | null;
  completedAt?: string | null;
  conversationId?: string | null;
  count: number;
  createdAt: string;
  creditsSpent: number;
  durationMs?: number | null;
  errorCode?: string | null;
  errorMessage?: string | null;
  generationType: GenerationType;
  id: string;
  images: GenerationImage[];
  videos?: GenerationVideo[];
  aspectRatio?: string | null;
  durationSeconds?: number | null;
  model: string;
  moderation?: string;
  negativePrompt?: string | null;
  outputCompression?: number | null;
  outputFormat?: string;
  gifFrameCount?: number | null;
  gifFrameDurationMs?: number | null;
  prompt: string;
  providerChannelId?: string | null;
  providerMode: "built_in" | "custom";
  quality?: string;
  size: string;
  sourceImageUrl?: string | null;
  sourceImageUrls?: string[];
  unavailableSourceCount?: number;
  startedAt?: string | null;
  status: "pending" | "succeeded" | "failed";
  updatedAt?: string;
};

export type ChannelInfo = {
  creditCost: number;
  gifModels?: string[];
  gifFrameCount?: number;
  gifFrameCreditCost?: number;
  defaultModel: string;
  id: string;
  models: string[];
  name: string;
};

export type SavedProviderInfo = {
  baseUrl: string;
  id: string;
  label: string | null;
  model: string;
  models: string[];
  updatedAt: string;
};

export type CustomProviderDraft = {
  apiKey: string;
  baseUrl: string;
  label: string;
  model: string;
  models: string[];
  remember: boolean;
};

export type ProviderSelectionMode = ProviderMode;

export type ReferenceImage = {
  id: string;
  file: File | null;
  previewUrl: string;
  sourceUrl?: string;
};

// 创作台专用；画布节点与静态格式选项继续使用 GenerationOutputFormat。
export type StudioOutputFormat = GenerationOutputFormat | "gif";

export type StudioGifQuote = {
  base: number;
  frames: number;
  frameDurationMs: number;
  perFrame: number;
  total: number;
};

export type ReusableGenerationConfig = {
  channelId?: string | null;
  count: number;
  generationType: GenerationType;
  model: string;
  moderation: GenerationModeration;
  negativePrompt: string;
  outputCompression: number;
  outputFormat: StudioOutputFormat;
  prompt: string;
  quality: GenerationQuality;
  size: GenerationSizeToken;
  sourceImageUrls: string[];
};

export type SessionInfo = {
  id: string;
  title: string;
  generationIds: string[];
  generationCount?: number;
  createdAt: string;
};

export type SizeOption = {
  detail?: string;
  label: string;
  value: GenerationSizeToken | "custom";
};

export type GenerationFormState = {
  size: GenerationSizeToken;
  quality: GenerationQuality;
  outputFormat: GenerationOutputFormat;
};

export type StudioTurnstile = {
  isEnabled: boolean;
  siteKey: string | null;
  protectGenerate: boolean;
};
