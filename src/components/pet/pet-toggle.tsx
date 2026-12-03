"use client";

/* eslint-disable @next/next/no-img-element */

import { useEffect, useRef, useState } from "react";
import { Sparkles } from "lucide-react";

import { getPetById, PETS, type PetId } from "@/components/pet/pet-catalog";
import {
  usePetEnabled,
  useSelectedPetId,
  writePetEnabled,
  writeSelectedPetId,
} from "@/components/pet/pet-state";
import { cn } from "@/lib/utils";

export type PetToggleVariant = "default" | "compact";

type PetToggleProps = {
  variant?: PetToggleVariant;
  className?: string;
};

// 桌面宠物开关：default 用于个人中心/抽屉，compact 用于顶栏单钮浮层
export function PetToggle({ variant = "default", className }: PetToggleProps) {
  const enabled = usePetEnabled();
  const selectedPetId = useSelectedPetId();
  const selectedPet = getPetById(selectedPetId);
  const [selectorOpen, setSelectorOpen] = useState(false);
  const closeTimerRef = useRef<number | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);

  function clearCloseTimer() {
    if (!closeTimerRef.current) return;
    window.clearTimeout(closeTimerRef.current);
    closeTimerRef.current = null;
  }

  function openSelector() {
    clearCloseTimer();
    setSelectorOpen(true);
  }

  function closeSelectorSoon() {
    clearCloseTimer();
    closeTimerRef.current = window.setTimeout(() => {
      setSelectorOpen(false);
      closeTimerRef.current = null;
    }, 160);
  }

  function handleToggle() {
    writePetEnabled(!enabled);
  }

  function handleSelectPet(petId: PetId) {
    writeSelectedPetId(petId);
    writePetEnabled(true);
    setSelectorOpen(false);
  }

  useEffect(() => {
    function handleDocumentPointerDown(event: MouseEvent) {
      if (!rootRef.current?.contains(event.target as Node)) {
        setSelectorOpen(false);
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && selectorOpen) {
        setSelectorOpen(false);
        triggerRef.current?.focus();
      }
    }

    document.addEventListener("pointerdown", handleDocumentPointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handleDocumentPointerDown);
      document.removeEventListener("keydown", handleKeyDown);
      clearCloseTimer();
    };
  }, [selectorOpen]);

  const label = enabled ? "宠物：开" : "宠物：关";
  const title = enabled ? "关闭桌面宠物" : "开启桌面宠物";

  if (variant === "compact") {
    return (
      <div ref={rootRef} className={cn("relative inline-flex shrink-0 items-center", className)}>
        <button
          ref={triggerRef}
          type="button"
          onClick={() => setSelectorOpen((prev) => !prev)}
          aria-haspopup="dialog"
          aria-expanded={selectorOpen}
          aria-label={`桌面宠物，当前${enabled ? "已开启" : "已关闭"}，角色${selectedPet.label}`}
          title={`桌面宠物 · ${selectedPet.label}（${enabled ? "已开启" : "已关闭"}）`}
          className={cn(
            "relative grid size-9 shrink-0 place-items-center rounded-full border bg-[#faf7f2]/90 shadow-[0_1px_2px_rgba(33,23,15,0.04)] transition hover:border-[var(--accent)]/60 hover:bg-[#fffdf9]",
            selectorOpen || enabled
              ? "border-[var(--accent)]/55 ring-2 ring-[var(--accent)]/10"
              : "border-[var(--line)]",
          )}
        >
          <img
            src={selectedPet.thumbUrl}
            alt=""
            aria-hidden="true"
            draggable={false}
            className={cn(
              "size-6 object-contain transition",
              enabled ? "opacity-100" : "opacity-60 grayscale-[35%]",
            )}
          />
          <span
            aria-hidden="true"
            className={cn(
              "absolute right-0.5 bottom-0.5 size-2 rounded-full ring-2 ring-[#faf7f2] transition-colors",
              enabled ? "bg-[var(--accent)]" : "bg-[#b8aea0]",
            )}
          />
        </button>

        {selectorOpen ? (
          <div
            role="dialog"
            aria-label="桌面宠物设置"
            className="absolute right-0 top-full z-50 mt-2 w-64 rounded-2xl border border-[var(--line)] bg-[#fcf9f4] p-3 shadow-[0_18px_48px_-12px_rgba(33,23,15,0.18)]"
          >
            <div className="flex items-center justify-between gap-2 border-b border-[var(--line)] pb-2.5">
              <div className="min-w-0">
                <p className="text-xs font-semibold text-[var(--ink)]">桌面宠物</p>
                <p className="mt-0.5 truncate text-[11px] text-[var(--ink-soft)]">
                  当前角色：{selectedPet.label}
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={enabled}
                aria-label={title}
                onClick={handleToggle}
                className={cn(
                  "relative inline-flex h-6 w-10 shrink-0 items-center rounded-full border transition-colors",
                  enabled
                    ? "border-[var(--accent)] bg-[var(--accent)]"
                    : "border-[var(--line)] bg-[var(--surface-strong)]",
                )}
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    "inline-block size-4 rounded-full bg-white shadow-sm transition-transform",
                    enabled ? "translate-x-5" : "translate-x-0.5",
                  )}
                />
              </button>
            </div>

            <div role="listbox" aria-label="选择桌面宠物" className="mt-2.5 grid grid-cols-4 gap-1.5">
              {PETS.map((pet) => {
                const active = pet.id === selectedPet.id;
                return (
                  <button
                    key={pet.id}
                    type="button"
                    role="option"
                    aria-selected={active}
                    aria-label={`选择${pet.label}`}
                    onClick={() => handleSelectPet(pet.id as PetId)}
                    className={cn(
                      "flex min-w-0 flex-col items-center gap-1 rounded-xl border px-1.5 py-2 text-[11px] transition",
                      active
                        ? "border-[var(--accent)] bg-[var(--accent)]/10 font-medium text-[var(--accent)]"
                        : "border-transparent text-[var(--ink-soft)] hover:border-[var(--line)] hover:bg-white/60 hover:text-[var(--ink)]",
                    )}
                  >
                    <span className="grid size-10 place-items-center rounded-full bg-white/75">
                      <img
                        src={pet.thumbUrl}
                        alt=""
                        aria-hidden="true"
                        draggable={false}
                        className="size-9 object-contain"
                      />
                    </span>
                    <span className="w-full truncate text-center">{pet.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <div
      ref={rootRef}
      className={cn("relative inline-flex items-center gap-1.5", className)}
      onPointerEnter={(event) => {
        if (event.pointerType !== "touch") openSelector();
      }}
      onPointerLeave={(event) => {
        if (event.pointerType !== "touch") closeSelectorSoon();
      }}
    >
      <button
        type="button"
        onClick={handleToggle}
        title={title}
        aria-pressed={enabled}
        className={cn(
          "inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3 text-xs font-medium transition",
          enabled
            ? "border-[var(--accent)] bg-[var(--accent)]/8 text-[var(--accent)]"
            : "border-[var(--line)] bg-[#faf7f2]/85 text-[var(--ink-soft)] hover:border-[var(--accent)] hover:text-[var(--accent)]",
        )}
      >
        <Sparkles aria-hidden="true" className="size-3.5" strokeWidth={1.7} />
        <span>{label}</span>
      </button>

      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={selectorOpen}
        aria-label={`选择宠物，当前是${selectedPet.label}`}
        title="选择宠物"
        onClick={() => setSelectorOpen(true)}
        className={cn(
          "grid size-9 shrink-0 place-items-center rounded-full border bg-[var(--card-strong)] shadow-sm transition hover:-translate-y-0.5",
          selectorOpen || enabled ? "border-[var(--accent)]" : "border-[var(--line)]",
        )}
      >
        <img
          src={selectedPet.thumbUrl}
          alt=""
          aria-hidden="true"
          draggable={false}
          className="size-7 object-contain"
        />
      </button>

      {selectorOpen ? (
        <div
          role="listbox"
          aria-label="选择桌面宠物"
          className="absolute right-0 top-full z-50 mt-2 w-64 rounded-2xl border border-[var(--line)] bg-[#fcf9f4] p-2 shadow-[0_18px_48px_-12px_rgba(33,23,15,0.18)]"
        >
          <div className="grid grid-cols-4 gap-1.5">
            {PETS.map((pet) => {
              const active = pet.id === selectedPet.id;
              return (
                <button
                  key={pet.id}
                  type="button"
                  role="option"
                  aria-selected={active}
                  aria-label={`选择${pet.label}`}
                  onClick={() => handleSelectPet(pet.id as PetId)}
                  className={cn(
                    "flex min-w-0 flex-col items-center gap-1 rounded-xl border px-1.5 py-2 text-[11px] transition",
                    active
                      ? "border-[var(--accent)] bg-[var(--accent)]/10 text-[var(--accent)]"
                      : "border-transparent text-[var(--ink-soft)] hover:border-[var(--line)] hover:bg-white/60 hover:text-[var(--ink)]",
                  )}
                >
                  <span className="grid size-10 place-items-center rounded-full bg-white/75">
                    <img
                      src={pet.thumbUrl}
                      alt=""
                      aria-hidden="true"
                      draggable={false}
                      className="size-9 object-contain"
                    />
                  </span>
                  <span className="w-full truncate text-center">{pet.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      ) : null}
    </div>
  );
}
