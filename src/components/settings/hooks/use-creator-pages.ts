"use client";

import { useEffect, useRef, useState } from "react";

import type { CreatorPage } from "@/lib/user-center-types";

// 明细与里程碑各自持有游标。RSC 刷新或切换账户后，只接受新首屏对应的后续页。
export function useCreatorPages<T>(
  view: "history" | "milestones",
  initial: CreatorPage<T> | null,
) {
  const [state, setState] = useState({
    source: initial,
    page: initial,
    loading: false,
    error: false,
  });
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => {
    request.current?.abort();
    request.current = null;
  }, [initial]);
  const current = state.source === initial ? state : {
    source: initial, page: initial, loading: false, error: false,
  };
  async function loadMore() {
    const previous = current.page;
    if (!previous?.next || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setState({ ...current, loading: true, error: false });
    try {
      const params = new URLSearchParams({ view, ...previous.next });
      const response = await fetch(`/api/me/creator-incentives?${params}`, {
        cache: "no-store",
        signal: controller.signal,
      });
      const result = await response.json() as { data?: { view: string; page: CreatorPage<T> | null } };
      if (controller.signal.aborted) return;
      const page = result.data?.page;
      if (!response.ok || result.data?.view !== view || !page || !Array.isArray(page.items)) {
        throw new Error("请刷新后重试");
      }
      setState({
        source: initial,
        page: { items: [...previous.items, ...page.items], next: page.next },
        error: false,
        loading: false,
      });
    } catch {
      if (!controller.signal.aborted) setState({ ...current, loading: false, error: true });
    } finally {
      if (request.current === controller) request.current = null;
    }
  }
  return { ...current, loadMore };
}
