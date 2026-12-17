import {
  GenerationStatus,
  GenerationType,
  ProviderMode,
  Role,
  ShowcaseStatus,
  type Conversation,
  type GeneratedVideo,
  type GenerationImage,
  type GenerationJob,
  type User,
} from "@prisma/client";

import type { ImageAvailability, ProviderMode as UiProviderMode, UserRole } from "@/lib/types";
import type { GenerationType as UiGenerationType } from "@/lib/types";
import { canShowWorkPrompt, type WorkShowcaseStatus } from "@/lib/work-showcase";
import { isImageAvailable, type ImageAvailabilitySource } from "@/lib/storage/image-availability";
import { presentGenerationImage } from "@/lib/storage/image-presentation";
import { projectGenerationSourceUrls, type ImageSourceUrlReader, type PresentedSourceInfo } from "@/lib/storage/image-source-presentation";

export type SerializedGeneration = PresentedSourceInfo & {
  cancelRequestedAt: string | null;
  completedAt: string | null;
  contractVersion: number;
  conversationId: string | null;
  count: number;
  createdAt: string;
  creditsSpent: number;
  durationMs: number | null;
  errorCode: string | null;
  errorMessage: string | null;
  featuredAt: string | null;
  generationType: "text_to_image" | "image_to_image" | "text_to_video" | "image_to_video";
  handoffState: string | null;
  id: string;
  aspectRatio: string | null;
  durationSeconds: number | null;
  images: Array<{
    availability?: ImageAvailability;
    actualHeight: number | null;
    actualSize: string | null;
    actualWidth: number | null;
    id: string;
    url: string;
  }>;
  videos: Array<{
    durationSeconds: number | null;
    height: number | null;
    id: string;
    posterUrl: string | null;
    url: string;
    width: number | null;
  }>;
  model: string;
  moderation: string;
  negativePrompt: string | null;
  outputCompression: number | null;
  outputFormat: string;
  gifFrameCount?: number | null;
  gifFrameDurationMs?: number | null;
  prompt: string;
  providerChannelId: string | null;
  providerMode: UiProviderMode;
  quality: string;
  size: string;
  sourceImageUrl: string | null;
  sourceImageUrls: string[];
  startedAt: string | null;
  status: "pending" | "succeeded" | "failed";
  updatedAt: string;
};

export type SerializedConversation = {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  generationIds: string[];
};

export function serializeConversation(
  conversation: Conversation & { generations?: Array<Pick<GenerationJob, "id">> },
): SerializedConversation {
  return {
    createdAt: conversation.createdAt.toISOString(),
    generationIds: conversation.generations?.map((g) => g.id) ?? [],
    id: conversation.id,
    title: conversation.title,
    updatedAt: conversation.updatedAt.toISOString(),
  };
}

type WorkAuthorFields = Pick<User, "avatarUrl" | "id" | "nickname">;

type WorkJobFields = Pick<
  GenerationJob,
  "createdAt" | "id" | "model" | "negativePrompt" | "prompt" | "size" | "status" | "userId"
>;

type WorkReviewerFields = Pick<User, "email" | "id">;

export type WorkRecord = GenerationImage & ImageAvailabilitySource & {
  job: WorkJobFields & {
    user?: { nickname: string | null } | null;
  };
  reviewedBy?: WorkReviewerFields | null;
};

export type AdminWorkRecord = GenerationImage & ImageAvailabilitySource & {
  job: WorkJobFields & {
    user: WorkReviewerFields & { nickname: string | null };
  };
  reviewedBy?: WorkReviewerFields | null;
};

export type SerializedWork = {
  availability?: ImageAvailability;
  authorNickname: string | null;
  createdAt: string;
  featuredAt: string | null;
  generationCreatedAt: string;
  generationStatus: "failed" | "pending" | "succeeded";
  id: string;
  jobId: string;
  model: string;
  negativePrompt: string | null;
  ownerId: string;
  prompt: string;
  reviewNote: string | null;
  reviewedAt: string | null;
  reviewedById: string | null;
  reviewer: {
    email: string;
    id: string;
  } | null;
  showcaseStatus: WorkShowcaseStatus;
  showPromptPublic: boolean;
  size: string;
  submittedAt: string | null;
  url: string;
};

export type SerializedAdminWork = SerializedWork & {
  author: {
    email: string;
    id: string;
  };
};

export type SerializedPublicWorkDetail = {
  availability?: ImageAvailability;
  authorNickname: string | null;
  createdAt: string;
  featuredAt: string | null;
  id: string;
  model: string;
  negativePrompt: string | null;
  prompt: string | null;
  showcaseStatus: WorkShowcaseStatus;
  showPromptPublic: boolean;
  size: string;
  url: string;
};

export type SerializedFeaturedWork = {
  availability?: ImageAvailability;
  authorAvatar: string | null;
  authorName: string;
  featuredAt: string | null;
  id: string;
  image: string;
  likeCount: number;
  likedByMe: boolean;
  prompt: string;
  showPromptPublic: boolean;
  // 形如 "1024x1536"。让前端在图片解码前就能用真实长宽比预留容器高度，
  // 避免 CSS columns 瀑布流在滚动期因图片陆续到达而重排跳列。
  size: string;
  title: string;
};

export function toPrismaProviderMode(providerMode: UiProviderMode) {
  return providerMode === "built_in"
    ? ProviderMode.BUILT_IN
    : ProviderMode.CUSTOM;
}

export function toPrismaGenerationType(generationType: UiGenerationType) {
  switch (generationType) {
    case "image_to_image":
      return GenerationType.IMAGE_TO_IMAGE;
    case "text_to_video":
      return GenerationType.TEXT_TO_VIDEO;
    case "image_to_video":
      return GenerationType.IMAGE_TO_VIDEO;
    default:
      return GenerationType.TEXT_TO_IMAGE;
  }
}

export function fromPrismaProviderMode(providerMode: ProviderMode): UiProviderMode {
  return providerMode === ProviderMode.BUILT_IN ? "built_in" : "custom";
}

export function fromPrismaGenerationType(generationType: GenerationType): UiGenerationType {
  switch (generationType) {
    case GenerationType.IMAGE_TO_IMAGE:
      return "image_to_image";
    case GenerationType.TEXT_TO_VIDEO:
      return "text_to_video";
    case GenerationType.IMAGE_TO_VIDEO:
      return "image_to_video";
    default:
      return "text_to_image";
  }
}

export function fromPrismaRole(role: Role): UserRole {
  return role === Role.ADMIN ? "admin" : "user";
}

export function fromPrismaShowcaseStatus(status: ShowcaseStatus): WorkShowcaseStatus {
  return status;
}

export function serializeUser(user: Pick<User, "id" | "email" | "role" | "credits" | "nickname" | "avatarUrl">) {
  return {
    avatarUrl: user.avatarUrl,
    credits: user.credits,
    email: user.email,
    id: user.id,
    nickname: user.nickname,
    role: fromPrismaRole(user.role),
  };
}

export function serializeWork(work: WorkRecord): SerializedWork {
  const presentation = presentGenerationImage(work);
  return {
    availability: presentation.availability,
    authorNickname: work.job.user?.nickname ?? null,
    createdAt: work.createdAt.toISOString(),
    featuredAt: work.featuredAt?.toISOString() ?? null,
    generationCreatedAt: work.job.createdAt.toISOString(),
    generationStatus:
      work.job.status === GenerationStatus.SUCCEEDED
        ? "succeeded"
        : work.job.status === GenerationStatus.FAILED
          ? "failed"
          : "pending",
    id: work.id,
    jobId: work.jobId,
    model: work.job.model,
    negativePrompt: work.job.negativePrompt,
    ownerId: work.job.userId,
    prompt: work.job.prompt,
    reviewNote: work.reviewNote,
    reviewedAt: work.reviewedAt?.toISOString() ?? null,
    reviewedById: work.reviewedById,
    reviewer: work.reviewedBy
      ? {
          email: work.reviewedBy.email,
          id: work.reviewedBy.id,
        }
      : null,
    showcaseStatus: fromPrismaShowcaseStatus(work.showcaseStatus),
    showPromptPublic: work.showPromptPublic,
    size: work.job.size,
    submittedAt: work.submittedAt?.toISOString() ?? null,
    url: presentation.url,
  };
}

export function serializeAdminWork(work: AdminWorkRecord): SerializedAdminWork {
  return {
    ...serializeWork(work),
    author: {
      email: work.job.user.email,
      id: work.job.user.id,
    },
  };
}

// Public detail props are an allowlist: future owner/review fields must stay server-side.
export function serializePublicWorkDetail(work: SerializedWork): SerializedPublicWorkDetail {
  const showPrompt = canShowWorkPrompt({
    isOwner: false,
    showcaseStatus: work.showcaseStatus,
    showPromptPublic: work.showPromptPublic,
  });

  return {
    availability: work.availability ?? "available",
    authorNickname: work.authorNickname,
    createdAt: work.createdAt,
    featuredAt: work.featuredAt,
    id: work.id,
    model: work.model,
    negativePrompt: showPrompt ? work.negativePrompt : null,
    prompt: showPrompt ? work.prompt : null,
    showcaseStatus: work.showcaseStatus,
    showPromptPublic: work.showPromptPublic,
    size: work.size,
    url: isImageAvailable(work.availability) ? work.url : "",
  };
}

type FeaturedFields = {
  job: Pick<WorkJobFields, "model" | "prompt" | "size"> & {
    user: WorkAuthorFields;
  };
  _count?: {
    likes: number;
  };
  likes?: Array<{
    userId: string;
  }>;
};

export type FeaturedWorkRecord = FeaturedFields & ImageAvailabilitySource &
  Pick<GenerationImage, "id" | "url" | "featuredAt" | "showPromptPublic">;

export function serializeFeaturedWork(work: FeaturedWorkRecord): SerializedFeaturedWork {
  const author = work.job.user;
  const presentation = presentGenerationImage(work);
  return {
    availability: presentation.availability === "available" && !presentation.url ? "unavailable" : presentation.availability,
    authorAvatar: author.avatarUrl,
    authorName: author.nickname || "匿名创作者",
    featuredAt: work.featuredAt?.toISOString() ?? null,
    id: work.id,
    image: presentation.url,
    likeCount: work._count?.likes ?? 0,
    likedByMe: Boolean(work.likes?.length),
    prompt: work.showPromptPublic ? work.job.prompt : "作者未公开提示词",
    showPromptPublic: work.showPromptPublic,
    size: work.job.size,
    title: work.job.model,
  };
}

export type SerializedFeaturedVideo = {
  authorAvatar: string | null;
  authorName: string;
  durationSeconds: number | null;
  featuredAt: string | null;
  id: string;
  likeCount: number;
  likedByMe: boolean;
  posterUrl: string | null;
  prompt: string;
  size: string;
  title: string;
  videoUrl: string;
};

export type FeaturedVideoRecord = FeaturedFields &
  Pick<GeneratedVideo, "id" | "url" | "featuredAt" | "showPromptPublic" | "durationSeconds" | "posterUrl">;

export function serializeFeaturedVideo(video: FeaturedVideoRecord): SerializedFeaturedVideo {
  const author = video.job.user;
  return {
    authorAvatar: author.avatarUrl,
    authorName: author.nickname || "匿名创作者",
    durationSeconds: typeof video.durationSeconds === "number" ? video.durationSeconds : null,
    featuredAt: video.featuredAt?.toISOString() ?? null,
    id: video.id,
    likeCount: video._count?.likes ?? 0,
    likedByMe: Boolean(video.likes?.length),
    posterUrl: typeof video.posterUrl === "string" ? video.posterUrl : null,
    prompt: video.showPromptPublic ? video.job.prompt : "作者未公开提示词",
    size: video.job.size,
    title: video.job.model,
    videoUrl: video.url,
  };
}

export function serializeGeneration(
  job: GenerationJob & PresentedSourceInfo & { images: Array<GenerationImage & ImageAvailabilitySource>; videos?: GeneratedVideo[] },
): SerializedGeneration {
  const generationType = fromPrismaGenerationType(
    "generationType" in job && job.generationType
      ? (job.generationType as GenerationType)
      : GenerationType.TEXT_TO_IMAGE,
  );
  const sourceImageUrl =
    "sourceImageUrl" in job && typeof job.sourceImageUrl === "string"
      ? job.sourceImageUrl
      : null;
  const sourceImageUrls =
    "sourceImageUrls" in job && Array.isArray(job.sourceImageUrls)
      ? job.sourceImageUrls.filter((url): url is string => typeof url === "string")
      : sourceImageUrl
        ? [sourceImageUrl]
        : [];
  const startedAt =
    "startedAt" in job && job.startedAt instanceof Date
      ? job.startedAt
      : null;
  const completedAt =
    "completedAt" in job && job.completedAt instanceof Date
      ? job.completedAt
      : null;
  const durationMs = completedAt
    ? Math.max(0, completedAt.getTime() - job.createdAt.getTime())
    : null;

  // Only GIF batches receive ascending IDs in provider order. Preserve the
  // original order of ordinary images, including legacy jobs with random IDs.
  const images = job.outputFormat === "gif" && job.images.length > 1
    ? [...job.images].sort((a, b) =>
      a.createdAt.getTime() - b.createdAt.getTime() || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    : job.images;

  return {
    cancelRequestedAt:
      "cancelRequestedAt" in job && job.cancelRequestedAt instanceof Date
        ? job.cancelRequestedAt.toISOString()
        : null,
    completedAt: completedAt?.toISOString() ?? null,
    contractVersion:
      "contractVersion" in job && typeof job.contractVersion === "number"
        ? job.contractVersion
        : 0,
    conversationId:
      "conversationId" in job && typeof job.conversationId === "string"
        ? job.conversationId
        : null,
    count: job.count,
    createdAt: job.createdAt.toISOString(),
    creditsSpent: job.creditsSpent,
    durationMs,
    errorCode:
      "errorCode" in job && typeof job.errorCode === "string"
        ? job.errorCode
        : null,
    errorMessage: job.errorMessage,
    featuredAt: job.featuredAt?.toISOString() ?? null,
    generationType,
    aspectRatio:
      "aspectRatio" in job && typeof job.aspectRatio === "string" ? job.aspectRatio : null,
    durationSeconds:
      "durationSeconds" in job && typeof job.durationSeconds === "number"
        ? job.durationSeconds
        : null,
    id: job.id,
    handoffState:
      "handoffState" in job && typeof job.handoffState === "string"
        ? job.handoffState
        : null,
    images: images.map((image) => {
      const width = "width" in image && typeof image.width === "number" ? image.width : null;
      const height = "height" in image && typeof image.height === "number" ? image.height : null;
      const actualSize = width && height ? `${width}x${height}` : null;
      const presentation = presentGenerationImage(image);
      return {
        availability: presentation.availability,
        actualHeight: height,
        actualSize,
        actualWidth: width,
        id: image.id,
        url: presentation.url,
      };
    }),
    videos:
      "videos" in job && Array.isArray(job.videos)
        ? job.videos.map((video) => ({
            durationSeconds:
              typeof video.durationSeconds === "number" ? video.durationSeconds : null,
            height: typeof video.height === "number" ? video.height : null,
            id: video.id,
            posterUrl: typeof video.posterUrl === "string" ? video.posterUrl : null,
            url: video.url,
            width: typeof video.width === "number" ? video.width : null,
          }))
        : [],
    model: job.model,
    moderation:
      "moderation" in job && typeof job.moderation === "string"
        ? job.moderation
        : "auto",
    negativePrompt: job.negativePrompt,
    outputCompression:
      "outputCompression" in job && typeof job.outputCompression === "number"
        ? job.outputCompression
        : null,
    outputFormat:
      "outputFormat" in job && typeof job.outputFormat === "string"
        ? job.outputFormat
        : "png",
    ...(job.outputFormat === "gif" ? {
      gifFrameCount: job.gifFrameCount,
      gifFrameDurationMs: job.gifFrameDurationMs,
    } : {}),
    prompt: job.prompt,
    providerChannelId:
      "providerChannelId" in job && typeof job.providerChannelId === "string"
        ? job.providerChannelId
        : null,
    providerMode: fromPrismaProviderMode(job.providerMode),
    quality:
      "quality" in job && typeof job.quality === "string"
        ? job.quality
        : "auto",
    size: job.size,
    sourceImageUrl: sourceImageUrls[0] ?? null,
    sourceImageUrls,
    ...(generationType === "image_to_image" ? { unavailableSourceCount: job.unavailableSourceCount ?? 0 } : {}),
    startedAt: startedAt?.toISOString() ?? null,
    status:
      job.status === GenerationStatus.SUCCEEDED
        ? "succeeded"
        : job.status === GenerationStatus.FAILED
          ? "failed"
          : "pending",
    updatedAt: job.updatedAt.toISOString(),
  };
}

export async function serializeGenerationsForClient(
  jobs: Array<Parameters<typeof serializeGeneration>[0]>, reader?: ImageSourceUrlReader,
): Promise<SerializedGeneration[]> {
  return projectGenerationSourceUrls(jobs.map(serializeGeneration), reader);
}

export async function serializeGenerationForClient(
  job: Parameters<typeof serializeGeneration>[0], reader?: ImageSourceUrlReader,
): Promise<SerializedGeneration> {
  return (await serializeGenerationsForClient([job], reader))[0];
}
