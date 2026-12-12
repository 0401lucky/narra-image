import type { GenerationItem } from "./types";

export type GenerationDisplayStatus = GenerationItem["status"] | "cancelling" | "cancelled";

// 工作台只根据已确认的终态和错误码显示取消，保留历史记录原有的失败兜底。
export function getGenerationDisplayStatus(record: GenerationItem, cancelling = false): GenerationDisplayStatus {
  if (record.status === "succeeded") return record.images.length ? "succeeded" : "failed";
  if (record.status === "failed") return record.errorCode === "GENERATION_CANCELLED" ? "cancelled" : "failed";
  const requested = record.cancelRequestedAt;
  return cancelling || (typeof requested === "string" && Number.isFinite(Date.parse(requested)))
    ? "cancelling"
    : "pending";
}
