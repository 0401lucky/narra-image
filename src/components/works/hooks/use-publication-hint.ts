"use client";

import { useEffect, useState } from "react";

import type { CreatorPublicationHint } from "@/lib/user-center-types";

// 只在作者打开投稿弹窗时读取现行资格。提示不是结算凭据，加载失败也不阻塞正常投稿。
export function usePublicationHint(workId: string) {
  const [notice, setNotice] = useState<CreatorPublicationHint | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    void fetch(`/api/me/works/${encodeURIComponent(workId)}/incentives`, {
      cache: "no-store",
      signal: controller.signal,
    }).then(async (response) => {
      if (!response.ok) return;
      const result = await response.json() as { data?: { notice?: CreatorPublicationHint | null } };
      const hint = result.data?.notice;
      if (!controller.signal.aborted && hint && Array.isArray(hint.hidden) && Array.isArray(hint.shared)) {
        setNotice(hint);
      }
    }).catch(() => {
      // Never fall back to cached/default reward values.
    });
    return () => controller.abort();
  }, [workId]);
  return notice;
}
