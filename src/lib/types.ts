export type ProviderMode = "built_in" | "custom";
export type GenerationType = "text_to_image" | "image_to_image" | "text_to_video" | "image_to_video";
export type {
  GenerationSizeToken,
  SizeTier,
} from "@/lib/generation/sizes";
export { legacyGenerationSizeMap } from "@/lib/generation/sizes";

export type GenerationQuality = "auto" | "low" | "medium" | "high";
export type GenerationOutputFormat = "png" | "jpeg" | "webp";
export type ImagesOutputFormat = GenerationOutputFormat | "gif";
export type GenerationModeration = "auto" | "low";

export type UserRole = "user" | "admin";

export type ImageAvailability = "available" | "cleaned" | "unavailable";
