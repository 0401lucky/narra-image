"use client";

// 参考图状态 Hook：
// 1) 集中管理 ObjectURL 创建与释放，避免组件卸载时泄漏；
// 2) 限制最多 MAX_REFERENCE_IMAGES 张并产生友好提示；
// 3) 支持编排与单步撤销，草稿切换清除撤销记录；
// 4) addFiles 同步返回结果（不依赖 setState reducer 闭包的延迟执行）。
import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";

import { MAX_REFERENCE_IMAGES } from "../constants";
import type { ReferenceImage } from "../types";

type AddFilesResult = "ok" | "exceeded" | "empty";

type UseReferenceImagesResult = {
  referenceImages: ReferenceImage[];
  addFiles: (files: File[] | FileList | null) => AddFilesResult;
  addUrl: (url: string) => AddFilesResult;
  removeImage: (id: string) => void;
  removedPosition: number | null;
  undoRemove: () => string | null;
  clear: () => void;
  moveImage: (id: string, direction: -1 | 1) => void;
  reorderImage: (sourceId: string, targetId: string) => void;
  setImages: Dispatch<SetStateAction<ReferenceImage[]>>;
};

export function useReferenceImages(): UseReferenceImagesResult {
  const [referenceImages, setReferenceImages] = useState<ReferenceImage[]>([]);
  // 命令层同步保留当前图片，快速连按也能返回准确的容量结果。
  const [removedPosition, setRemovedPosition] = useState<number | null>(null);
  const removed = useRef<{ image: ReferenceImage; index: number; nextId?: string } | null>(null);
  const forgetRemoval = useCallback(() => {
    removed.current = null;
    setRemovedPosition(null);
  }, []);
  const imagesRef = useRef<ReferenceImage[]>([]);
  const updateImages = useCallback<Dispatch<SetStateAction<ReferenceImage[]>>>((update) => {
    const current = imagesRef.current;
    const next = typeof update === "function" ? update(current) : update;
    if (next === current) return;
    const keptUrls = new Set(next.map((image) => image.previewUrl));
    current.forEach((image) => {
      if (!keptUrls.has(image.previewUrl) && image.previewUrl.startsWith("blob:")) {
        URL.revokeObjectURL(image.previewUrl);
      }
    });
    if (next.length >= MAX_REFERENCE_IMAGES) forgetRemoval();
    imagesRef.current = next;
    setReferenceImages(next);
  }, [forgetRemoval]);

  // A wholesale replacement belongs to a different draft; undo must not cross it.
  const setImages = useCallback<Dispatch<SetStateAction<ReferenceImage[]>>>((update) => {
    forgetRemoval();
    updateImages(update);
  }, [forgetRemoval, updateImages]);

  useEffect(() => () => {
    imagesRef.current.forEach((image) => {
      if (image.previewUrl.startsWith("blob:")) URL.revokeObjectURL(image.previewUrl);
    });
    imagesRef.current = [];
    removed.current = null;
  }, []);

  const addFiles = useCallback((files: File[] | FileList | null): AddFilesResult => {
    const imageFiles = Array.from(files ?? []).filter((file) => file.type.startsWith("image/"));
    if (imageFiles.length === 0) return "empty";

    const remaining = Math.max(0, MAX_REFERENCE_IMAGES - imagesRef.current.length);
    const acceptedFiles = imageFiles.slice(0, remaining);
    const exceeded = acceptedFiles.length < imageFiles.length;

    if (acceptedFiles.length === 0) {
      return exceeded ? "exceeded" : "empty";
    }

    const additions: ReferenceImage[] = acceptedFiles.map((file) => ({
      file,
      id: `${Date.now()}_${file.name}_${Math.random().toString(36).slice(2, 8)}`,
      previewUrl: URL.createObjectURL(file),
    }));

    updateImages((current) => [...current, ...additions]);
    return exceeded ? "exceeded" : "ok";
  }, [updateImages]);

  const addUrl = useCallback((url: string): AddFilesResult => {
    if (!url.trim()) return "empty";
    if (imagesRef.current.length >= MAX_REFERENCE_IMAGES) return "exceeded";
    updateImages((current) => [...current, {
      id: `${Date.now()}_url_${Math.random().toString(36).slice(2, 8)}`,
      file: null,
      previewUrl: url,
      sourceUrl: url,
    }]);
    return "ok";
  }, [updateImages]);

  const removeImage = useCallback((id: string) => {
    const items = imagesRef.current;
    const index = items.findIndex((item) => item.id === id);
    if (index < 0) return;
    removed.current = { image: items[index], index, nextId: items[index + 1]?.id };
    setRemovedPosition(index + 1);
    updateImages(items.filter((item) => item.id !== id));
  }, [updateImages]);

  const undoRemove = useCallback(() => {
    const last = removed.current;
    const items = imagesRef.current;
    if (!last || items.length >= MAX_REFERENCE_IMAGES) return null;
    const image = last.image.file
      ? { ...last.image, previewUrl: URL.createObjectURL(last.image.file) }
      : last.image;
    const neighbor = items.findIndex((item) => item.id === last.nextId);
    const at = neighbor < 0 ? Math.min(items.length, last.index) : neighbor;
    forgetRemoval();
    updateImages([...items.slice(0, at), image, ...items.slice(at)]);
    return image.id;
  }, [forgetRemoval, updateImages]);

  const clear = useCallback(() => setImages([]), [setImages]);

  const moveImage = useCallback((id: string, direction: -1 | 1) => {
    updateImages((current) => {
      const index = current.findIndex((item) => item.id === id);
      if (index < 0) return current;
      const nextIndex = index + direction;
      if (nextIndex < 0 || nextIndex >= current.length) return current;

      const next = current.slice();
      const [target] = next.splice(index, 1);
      next.splice(nextIndex, 0, target);
      return next;
    });
  }, [updateImages]);

  const reorderImage = useCallback((sourceId: string, targetId: string) => {
    if (sourceId === targetId) return;
    updateImages((current) => {
      const sourceIndex = current.findIndex((item) => item.id === sourceId);
      const targetIndex = current.findIndex((item) => item.id === targetId);
      if (sourceIndex < 0 || targetIndex < 0) return current;

      const next = current.slice();
      const [source] = next.splice(sourceIndex, 1);
      next.splice(targetIndex, 0, source);
      return next;
    });
  }, [updateImages]);

  return {
    addFiles,
    addUrl,
    clear,
    moveImage,
    referenceImages,
    removeImage,
    removedPosition,
    undoRemove,
    reorderImage,
    setImages,
  };
}
