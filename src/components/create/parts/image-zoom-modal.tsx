"use client";

/* eslint-disable @next/next/no-img-element */

import { Check, Download, LoaderCircle } from "lucide-react";
import { useEffect, useRef, useState, type RefObject } from "react";

import { ImageInspector, useImageInspectorClose } from "@/components/ui/image-inspector";
import styles from "@/components/ui/image-inspector.module.css";
import { StudioGlyph } from "./studio-glyph";

export type ReferenceAddResult = { ok: true } | { ok: false; reason: string };

type ImageZoomModalProps = {
  src: string | null;
  meta?: {
    dimensionLabel?: string;
    ratioLabel?: string;
  } | null;
  returnFocus?: HTMLElement | null;
  focusFallback?: RefObject<HTMLElement | null>;
  onClose: () => void;
  onDownload: (url: string) => void;
  onUseForEdit?: (url: string) => ReferenceAddResult | Promise<ReferenceAddResult>;
  onGoToEdit?: () => void;
};

type ActionsProps = Pick<ImageZoomModalProps, "onDownload" | "onUseForEdit" | "onGoToEdit"> & {
  src: string;
};

const buttonClass = "inline-flex min-h-11 items-center justify-center gap-2 rounded-full px-4 py-2 text-sm font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white";

function ZoomActions({ src, onDownload, onUseForEdit, onGoToEdit }: ActionsProps) {
  const close = useImageInspectorClose();
  const [status, setStatus] = useState<"idle" | "adding" | "added">("idle");
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(true);
  const pending = useRef(false);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  async function addReference() {
    if (!onUseForEdit || pending.current || status === "added") return;
    pending.current = true;
    setStatus("adding");
    setError(null);
    try {
      const result = await onUseForEdit(src);
      if (!alive.current) return;
      if (result.ok) setStatus("added");
      else { setStatus("idle"); setError(result.reason); }
    } catch {
      if (alive.current) { setStatus("idle"); setError("未能加入参考图，请重试。"); }
    } finally {
      pending.current = false;
    }
  }

  return (
    <>
      <div className={styles.actions}>
        <button type="button" onClick={() => onDownload(src)} className={buttonClass + " bg-white/10 text-white hover:bg-white/20"}>
          <Download aria-hidden className="size-4" />
          保存高清原图
        </button>
        {onUseForEdit && (
          <button
            type="button"
            onClick={() => status === "added" ? onGoToEdit && close(onGoToEdit) : void addReference()}
            aria-busy={status === "adding"}
            aria-disabled={status === "adding" || (status === "added" && !onGoToEdit)}
            aria-label={status === "added" ? (onGoToEdit ? "已加入参考图，去编辑" : "已加入参考图") : undefined}
            className={buttonClass + " bg-[#f9f0e5] text-[#24170f] hover:bg-white aria-disabled:opacity-70"}
          >
            {status === "adding" ? <LoaderCircle aria-hidden className="size-4 motion-safe:animate-spin" /> : status === "added" ? (
              <>
                <img aria-hidden alt="" src={src} className="size-6 shrink-0 rounded object-cover" />
                <Check aria-hidden className="size-4 text-emerald-700" />
              </>
            ) : <StudioGlyph mark="reference" className="size-4" />}
            {status === "adding" ? "正在加入" : status === "added" ? (onGoToEdit ? "已加入 · 去编辑" : "已加入") : "加入参考图"}
          </button>
        )}
      </div>
      <span className="sr-only" role="status">{status === "added" ? "已加入参考图" : ""}</span>
      {error && <p className={styles.notice} role="alert">{error}</p>}
    </>
  );
}

export function ImageZoomModal({ src, meta, returnFocus, focusFallback, onClose, onDownload, onUseForEdit, onGoToEdit }: ImageZoomModalProps) {
  if (!src) return null;
  return (
    <ImageInspector
      alt="放大查看"
      closeLabel="关闭"
      src={src}
      returnFocus={returnFocus}
      focusFallback={focusFallback}
      onClose={onClose}
      meta={meta && (
        <>
          {meta.dimensionLabel && <span>{meta.dimensionLabel}</span>}
          {meta.ratioLabel && <span>{meta.ratioLabel}</span>}
        </>
      )}
    >
      <ZoomActions key={src} src={src} onDownload={onDownload} onUseForEdit={onUseForEdit} onGoToEdit={onGoToEdit} />
    </ImageInspector>
  );
}
