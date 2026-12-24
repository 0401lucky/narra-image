"use client";

import { useCallback, useReducer } from "react";

import { HERO_SCENES } from "../constants";
import type { HomeSceneId } from "../types";

export type SceneDirection = -1 | 1;
export type HeroSheetState = { attempt: number; status: "loading" | "ready" | "error" };
type SceneState = {
  active: HomeSceneId;
  requested: HomeSceneId | null;
  failed: HomeSceneId | null;
  direction: SceneDirection;
  turn: { from: HomeSceneId; to: HomeSceneId; direction: SceneDirection } | null;
  sheets: Partial<Record<HomeSceneId, HeroSheetState>>;
};
type Action =
  | { type: "request"; id: HomeSceneId; direction: SceneDirection }
  | { type: "settle"; id: HomeSceneId; attempt: number; ok: boolean };

const opening: SceneState = {
  active: "film", requested: "film", failed: null, direction: 1, turn: null,
  sheets: { film: { attempt: 0, status: "loading" } },
};

function show(state: SceneState, id: HomeSceneId, direction: SceneDirection): SceneState {
  return {
    ...state, active: id, requested: null, failed: null,
    turn: state.active === id || state.sheets[state.active]?.status !== "ready"
      ? null : { from: state.active, to: id, direction },
  };
}

function reduce(state: SceneState, action: Action): SceneState {
  const sheet = state.sheets[action.id];
  if (action.type === "request") {
    if (sheet?.status === "ready") return show(state, action.id, action.direction);
    return {
      ...state, requested: action.id, failed: null, direction: action.direction,
      sheets: sheet?.status === "loading" ? state.sheets : {
        ...state.sheets, [action.id]: { attempt: (sheet?.attempt ?? -1) + 1, status: "loading" },
      },
    };
  }
  if (!sheet || action.attempt !== sheet.attempt || sheet.status !== "loading") return state;
  const next: SceneState = {
    ...state,
    sheets: { ...state.sheets, [action.id]: { attempt: action.attempt, status: action.ok ? "ready" : "error" } },
  };
  if (state.requested !== action.id) return next; // A late completion warms the cache, never steals selection.
  return action.ok ? show(next, action.id, state.direction) : { ...next, requested: null, failed: action.id };
}

// Each requested sheet owns exactly one <img>. Decode the displayed node rather than
// preloading a second image and replacing it. The three published assets bound this cache.
export function useHeroScene() {
  const [state, dispatch] = useReducer(reduce, opening);
  const settleSheet = useCallback((id: HomeSceneId, attempt: number, ok: boolean) => {
    dispatch({ type: "settle", id, attempt, ok });
  }, []);
  return {
    scene: HERO_SCENES.find(({ id }) => id === state.active)!,
    imageState: state.sheets[state.active]!.status,
    sheets: state.sheets, settleSheet, turn: state.turn,
    requestedId: state.requested, failedId: state.failed,
    requestScene: (id: HomeSceneId, direction: SceneDirection = state.direction) => dispatch({ type: "request", id, direction }),
  };
}
