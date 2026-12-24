"use client";

import type { ReactNode, RefObject } from "react";

import { ImageInspector } from "@/components/ui/image-inspector";
import { getDetailImageUrl } from "@/lib/image-url";

type ImageLightboxProps = {
  alt?: string;
  children?: ReactNode;
  onClose: () => void;
  rawSrc?: boolean;
  disableMotion?: boolean;
  fallbackSrc?: string;
  focusFallback?: RefObject<HTMLElement | null>;
  returnFocus?: HTMLElement;
  src: string;
};

export function ImageLightbox({
  alt = "作品大图",
  children,
  onClose,
  rawSrc = false,
  disableMotion = false,
  fallbackSrc,
  focusFallback,
  returnFocus,
  src,
}: ImageLightboxProps) {
  return (
    <ImageInspector
      src={rawSrc ? src : getDetailImageUrl(src)}
      fallbackSrc={fallbackSrc}
      alt={alt}
      onClose={onClose}
      disableMotion={disableMotion}
      focusFallback={focusFallback}
      returnFocus={returnFocus}
    >
      {children}
    </ImageInspector>
  );
}
