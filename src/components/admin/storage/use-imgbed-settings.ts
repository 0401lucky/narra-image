"use client";

import { useEffect, useRef, useState } from "react";

import type { ImgBedSettings } from "@/lib/storage/imgbed-settings";
import { STORAGE_POLL_INTERVAL_MS, STORAGE_REQUEST_TIMEOUT_MS } from "./constants";

type Command = { method: "GET"; page: number } | { method: "POST" | "PUT"; body: unknown };
type Feedback = { error: boolean; text: string };
class RequestError extends Error {}

async function send(command: Command, controller: AbortController) {
  const read = async () => {
    const url = "/api/admin/storage/imgbed" + (command.method === "GET" ? "?page=" + command.page : "");
    const response = await fetch(url, {
      method: command.method, credentials: "same-origin", cache: "no-store", redirect: "error",
      signal: controller.signal,
      ...(command.method === "GET" ? {} : {
        headers: { "Content-Type": "application/json" }, body: JSON.stringify(command.body),
      }),
    });
    const result = await response.json() as { data?: ImgBedSettings; error?: string };
    if (response.status === 409) throw new RequestError("配置或任务状态已变化，请刷新后核对。");
    if (!response.ok || !result.data) throw new RequestError(result.error || "图床请求未完成，请刷新后核对。");
    return result.data;
  };
  const timer = setTimeout(() => controller.abort(), STORAGE_REQUEST_TIMEOUT_MS);
  try {
    const aborted = new Promise<never>((_, reject) => {
      controller.signal.addEventListener("abort", () => reject(new Error()), { once: true });
    });
    return await Promise.race([read(), aborted]);
  } finally {
    clearTimeout(timer);
  }
}

// 保存后等待 Worker 确认版本；真实试传只提交一次，后续只读。暂停时不堆积请求。
export function useImgBedSettings(initial: ImgBedSettings) {
  const [saved, setSaved] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const pending = useRef<AbortController | null>(null);
  const probePending = saved.probe?.state === "PENDING" || saved.probe?.state === "RUNNING";
  const waiting = (saved.source === "DATABASE" && saved.effectiveStatus === "UNCONFIRMED") || probePending;

  useEffect(() => () => {
    pending.current?.abort();
    pending.current = null;
  }, []);

  useEffect(() => {
    if (busy || !waiting) return;
    let disposed = false;
    let attempts = 0;
    let timer: ReturnType<typeof setTimeout>;
    let controller: AbortController | null = null;
    const poll = async () => {
      if (disposed || controller || pending.current || document.hidden) return;
      controller = new AbortController();
      try {
        const next = await send({ method: "GET", page: saved.page }, controller);
        if (disposed || pending.current) return;
        if (next.updatedAt !== saved.updatedAt || next.baseUrl !== saved.baseUrl) {
          setFeedback({ error: true, text: "配置已在其他页面更改，请刷新后核对。" });
          return;
        }
        setSaved(next);
        if (++attempts < 20) timer = setTimeout(poll, Math.min(8000, STORAGE_POLL_INTERVAL_MS * attempts));
      } catch {
        if (!disposed && !pending.current) setFeedback({ error: true, text: "暂时无法读取进度，请刷新图床状态。" });
      } finally {
        controller = null;
      }
    };
    const resume = () => {
      clearTimeout(timer);
      if (!document.hidden && attempts < 20) void poll();
    };
    timer = setTimeout(poll, STORAGE_POLL_INTERVAL_MS);
    document.addEventListener("visibilitychange", resume);
    return () => {
      disposed = true;
      controller?.abort();
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [busy, waiting, saved.page, saved.updatedAt, saved.baseUrl]);

  async function perform(command: Command, notice?: string) {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setFeedback(null);
    try {
      const next = await send(command, controller);
      if (pending.current !== controller) return;
      setSaved(next);
      if (notice) setFeedback({ error: false, text: notice });
      return next;
    } catch (error) {
      if (pending.current === controller) setFeedback({
        error: true,
        text: error instanceof RequestError ? error.message : "暂时无法确认操作结果，请刷新后核对。",
      });
    } finally {
      if (pending.current === controller) {
        pending.current = null;
        setBusy(false);
      }
    }
  }

  return { saved, probePending, busy, feedback, perform, clearFeedback: () => setFeedback(null) };
}
