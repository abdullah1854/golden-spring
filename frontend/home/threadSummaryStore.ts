import { useEffect, useSyncExternalStore } from "react";
import {
  decodeSavedBrief,
  encodeSavedBrief,
  exchangeBrief,
  prepareBriefPairing,
} from "./neonTransport";
import {
  SUMMARY_MODEL,
  readSummaryHistory,
  validBrief,
  validSavedBrief,
  type SavedBrief,
  type SummaryPage,
} from "./threadSummary.logic";

export type BriefState = {
  readonly saved: SavedBrief | null;
  readonly stage: "idle" | "restoring" | "reading" | "generating";
  readonly count: number;
  readonly error: string | null;
  readonly memoryOnly: boolean;
};
const empty: BriefState = { saved: null, stage: "idle", count: 0, error: null, memoryOnly: false };
const states = new Map<string, BriefState>();
const listeners = new Set<() => void>();
const jobs = new Map<string, AbortController>();
const CACHE = "golden-spring:optional-brief:v1:";
const MAX_SAVED = 60;
function publish(scope: string, next: BriefState) {
  states.delete(scope);
  states.set(scope, next);
  if (states.size > MAX_SAVED) {
    for (const [id, entry] of states) {
      if (entry.stage === "idle" && id !== scope) {
        states.delete(id);
        break;
      }
    }
  }
  for (const listener of listeners) listener();
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
async function restore(scope: string) {
  if (states.has(scope)) return;
  let stored: string | null;
  try {
    stored = localStorage.getItem(CACHE + scope);
  } catch {
    return;
  }
  if (!stored) return;
  const restoring: BriefState = { ...empty, stage: "restoring" };
  publish(scope, restoring);
  try {
    const decoded = await decodeSavedBrief(scope, stored);
    if (states.get(scope) === restoring)
      publish(
        scope,
        validSavedBrief(decoded) ? { ...empty, saved: decoded } : { ...empty, error: "restore" },
      );
  } catch (reason) {
    const error =
      reason instanceof Error &&
      ["pairing", "rejected", "desktop", "offline"].includes(reason.message)
        ? reason.message
        : "restore";
    if (states.get(scope) === restoring) publish(scope, { ...empty, error });
  }
}

export function useThreadBrief(scope: string) {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- decrypts only the saved brief for the active environment and thread after mount
  useEffect(() => {
    prepareBriefPairing();
    void restore(scope);
  }, [scope]);
  return useSyncExternalStore(
    subscribe,
    () => states.get(scope) ?? empty,
    () => empty,
  );
}

function persist(scope: string, encrypted: string) {
  const indexKey = CACHE + "index";
  const ids: unknown = JSON.parse(localStorage.getItem(indexKey) ?? "[]");
  const kept = Array.isArray(ids)
    ? ids.filter((id): id is string => typeof id === "string" && id !== scope && id !== "index")
    : [];
  kept.unshift(scope);
  for (const id of kept.slice(MAX_SAVED)) localStorage.removeItem(CACHE + id);
  localStorage.setItem(CACHE + scope, encrypted);
  localStorage.setItem(indexKey, JSON.stringify(kept.slice(0, MAX_SAVED)));
}

export function clearBrief(scope: string) {
  jobs.get(scope)?.abort();
  jobs.delete(scope);
  try {
    localStorage.removeItem(CACHE + scope);
  } catch {
    publish(scope, { ...empty, error: "clear" });
    return;
  }
  publish(scope, empty);
}
export function cancelBrief(scope: string) {
  jobs.get(scope)?.abort();
}

// The request is scoped to the clicked thread, even if the owner navigates away during inference.
export async function generateBrief(
  scope: string,
  revision: string,
  read: (cursor: string | null, signal: AbortSignal) => Promise<SummaryPage>,
) {
  if (jobs.has(scope)) return;
  const previous = states.get(scope) ?? empty;
  if (jobs.size) {
    publish(scope, { ...previous, error: "busy" });
    return;
  }
  const controller = new AbortController();
  jobs.set(scope, controller);
  const signal = controller.signal;
  const current = () => jobs.get(scope) === controller;
  publish(scope, { ...previous, stage: "reading", count: 0, error: null });
  try {
    const { records, messages } = await readSummaryHistory(
      (cursor) => read(cursor, signal),
      signal,
      (count) => {
        if (current()) publish(scope, { ...previous, stage: "reading", count, error: null });
      },
    );
    signal.throwIfAborted();
    publish(scope, { ...previous, stage: "generating", count: messages, error: null });
    const result = await exchangeBrief({ kind: "summarize", records }, signal);
    signal.throwIfAborted();
    if (!result || typeof result !== "object") throw new Error("invalid");
    if ("error" in result && typeof result.error === "string") throw new Error(result.error);
    if (
      !("model" in result) ||
      result.model !== SUMMARY_MODEL ||
      !("summary" in result) ||
      !validBrief(result.summary)
    )
      throw new Error("invalid");
    const saved: SavedBrief = {
      revision,
      createdAt: Date.now(),
      summary: result.summary,
      messages,
      sections: "sections" in result && typeof result.sections === "number" ? result.sections : 1,
    };
    let memoryOnly = false;
    try {
      const encrypted = await encodeSavedBrief(scope, saved);
      if (current() && !signal.aborted) persist(scope, encrypted);
    } catch {
      memoryOnly = true;
    }
    signal.throwIfAborted();
    if (current()) publish(scope, { ...empty, saved, memoryOnly });
  } catch (reason) {
    if (current())
      publish(scope, {
        ...previous,
        stage: "idle",
        error: signal.aborted ? null : reason instanceof Error ? reason.message : "runtime",
      });
  } finally {
    if (current()) jobs.delete(scope);
  }
}
