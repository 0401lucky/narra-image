"use client";

import { useEffect, useId, useRef, useState } from "react";

import { isImageAvailable } from "@/lib/storage/image-availability";
import type { GenerationItem } from "../types";
import styles from "./workbench-proof-compare.module.css";

type Side = "A" | "B";
type Layout = "spread" | "flip";
const other = (side: Side): Side => side === "A" ? "B" : "A";
type Choice = { id: string; index: number };

function initial(recordId?: string) {
  return { recordId, open: false, A: "", B: "", layout: "spread" as Layout, face: "A" as Side };
}

// The board rearranges the actual proof prints, not copies or separately loaded originals.
export function useProofCompare(record: GenerationItem | null) {
  const [state, setState] = useState(() => initial(record?.id));
  const choices: Choice[] = [];
  if (record?.status === "succeeded") {
    record.images.forEach((image, index) => {
      if (image.url && isImageAvailable(image.availability)) choices.push({ id: image.id, index });
    });
  }
  const enabled = choices.length >= 2;
  if (state.recordId !== record?.id) setState(initial(record?.id));
  else if (!enabled && state.open) setState({ ...state, open: false });

  const bCandidate = choices.find((item) => item.id === state.B);
  const a = choices.find((item) => item.id === state.A) ?? choices.find((item) => item !== bCandidate);
  const b = bCandidate && bCandidate !== a ? bCandidate : choices.find((item) => item !== a);
  const panelId = useId();
  const open = state.open && enabled;
  function close() {
    setState((prev) => ({ ...prev, open: false }));
  }
  return {
    panelId, enabled, open, close, choices, a, b, layout: state.layout, face: state.face,
    toggle: () => open ? close() : setState((prev) => ({ ...prev, open: enabled })),
    setLayout: (layout: Layout) => setState((prev) => ({ ...prev, layout })),
    setFace: (face: Side) => setState((prev) => ({ ...prev, face })),
    select: (side: Side, id: string) => {
      const peer = side === "A" ? b : a;
      const current = side === "A" ? a : b;
      if (!choices.some((item) => item.id === id) || !current || !peer) return;
      // Choosing the other proof swaps the pair. Both selectors always stay meaningful.
      setState((prev) => ({ ...prev, [side]: id, [other(side)]: id === peer.id ? current.id : peer.id }));
    },
  };
}

type ProofCompare = ReturnType<typeof useProofCompare>;

export function ProofCompareTools({ compare, peek }: { compare: ProofCompare; peek: (down: boolean) => void }) {
  const focus = useRef<HTMLSelectElement>(null);
  useEffect(() => { focus.current?.focus({ preventScroll: true }); }, []);
  const { layout, face } = compare;
  // Pointer capture, cancellation, losing the window and a lost key-up all settle back to the pinned face.
  useEffect(() => {
    if (layout !== "flip") return;
    const clear = () => peek(false);
    window.addEventListener("blur", clear);
    document.addEventListener("visibilitychange", clear);
    return () => {
      window.removeEventListener("blur", clear);
      document.removeEventListener("visibilitychange", clear);
      clear();
    };
  }, [layout, peek]);
  return (
    <div id={compare.panelId} role="group" aria-label="校样对比设置" className={styles.tools}>
      <div className={styles.picks}>
        {(["A", "B"] as const).map((side) => (
          <label className={styles.pick} key={side}>
            <span className={styles.mark} aria-hidden>{side}</span>
            <select aria-label={side + " 号校样"} ref={side === "A" ? focus : undefined}
              value={(side === "A" ? compare.a : compare.b)?.id ?? ""}
              onChange={(event) => compare.select(side, event.currentTarget.value)}>
              {compare.choices.map(({ id, index }) => <option key={id} value={id}>第 {index + 1} 张</option>)}
            </select>
          </label>
        ))}
      </div>
      <div className={styles.tabs} role="group" aria-label="对比方式" data-second={layout === "flip"}>
        <button type="button" aria-pressed={layout === "spread"} onClick={() => compare.setLayout("spread")}>并排</button>
        <button type="button" aria-pressed={layout === "flip"} onClick={() => compare.setLayout("flip")}>交替</button>
      </div>
      {layout === "flip" && <div className={styles.flipTools}>
        <div className={styles.tabs} role="group" aria-label="显示校样" data-second={face === "B"}>
          {(["A", "B"] as const).map((side) => <button type="button" key={side} aria-label={"显示 " + side}
            aria-pressed={face === side} onClick={() => compare.setFace(side)}>{side}</button>)}
        </div>
        <button type="button" className={styles.hold} onPointerDown={(event) => {
          if (event.button !== 0 || event.isPrimary === false) return;
          event.currentTarget.setPointerCapture?.(event.pointerId);
          peek(true);
        }} onPointerUp={() => peek(false)} onPointerCancel={() => peek(false)} onLostPointerCapture={() => peek(false)}
          onKeyDown={(event) => { if (event.key === " " || event.key === "Enter") { event.preventDefault(); peek(true); } }}
          onKeyUp={(event) => { if (event.key === " " || event.key === "Enter") { event.preventDefault(); peek(false); } }}
          onBlur={() => peek(false)}>按住看 {other(face)}</button>
      </div>}
    </div>
  );
}
