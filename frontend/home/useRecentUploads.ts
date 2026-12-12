import { useAtomValue } from "@effect/atom-react";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import {
  createEnvironmentRpcCommand,
  isAtomCommandInterrupted,
  runAtomCommand,
} from "@t3tools/client-runtime/state/runtime";
import {
  ORCHESTRATION_V2_WS_METHODS,
  type EnvironmentId,
  type ProjectId,
} from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { useEffect, useSyncExternalStore } from "react";

import { connectionAtomRuntime } from "../../connection/runtime";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { environmentThreadShells } from "../../state/threads";
import {
  collectRecentUploads,
  extractThreadUploads,
  pickRecentThreads,
  recentUploadThreads,
  threadNeedsUploads,
  uploadThreadsKey,
  type RecentUploadsScope,
  type ThreadUploadsEntry,
  type UploadThread,
} from "./recentUploads.logic";

const LOAD_CONCURRENCY = 2;
const LOAD_TIMEOUT_MS = 20_000;
const RETRY_FAILED_AFTER_MS = 60_000;

/** A one-shot read of the thread's latest bounded window, sliced to its messages; nothing stays subscribed. */
const threadMessagesRead = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "home:recent-uploads:thread-messages",
  tag: ORCHESTRATION_V2_WS_METHODS.getThreadProjection,
});

let previousThreads: readonly UploadThread[] = [];
let previousThreadsKey = "";
// Quiet shells already skip streaming ticks; this also skips status changes, so the
// gallery renders again only when a thread's title, project or latest user message moves.
const uploadThreadsAtom = Atom.make((get) => {
  const threads = recentUploadThreads(get(environmentThreadShells.quietThreadShellsAtom));
  const key = uploadThreadsKey(threads);
  if (key !== previousThreadsKey) {
    previousThreadsKey = key;
    previousThreads = threads;
  }
  return previousThreads;
}).pipe(Atom.withLabel("home:recent-upload-threads"));

// Kept for the session: a thread is read again only once its latest user message moves.
let entries: ReadonlyMap<string, ThreadUploadsEntry> = new Map();
const listeners = new Set<() => void>();
const wanted = new Map<symbol, readonly UploadThread[]>();
const inFlight = new Map<string, AbortController>();

function subscribeEntries(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const readEntries = () => entries;

function setEntry(key: string, entry: ThreadUploadsEntry) {
  const next = new Map(entries);
  next.set(key, entry);
  entries = next;
  for (const listener of listeners) listener();
}

function nextThread(nowMs: number): UploadThread | undefined {
  let next: UploadThread | undefined;
  for (const threads of wanted.values()) {
    for (const thread of threads) {
      if (inFlight.has(thread.key)) continue;
      if (!threadNeedsUploads(entries.get(thread.key), thread, nowMs, RETRY_FAILED_AFTER_MS)) {
        continue;
      }
      if (next === undefined || thread.stamp > next.stamp) next = thread;
    }
  }
  return next;
}

function pump() {
  while (inFlight.size < LOAD_CONCURRENCY) {
    const thread = nextThread(Date.now());
    if (thread === undefined) return;
    void load(thread);
  }
}

async function load(thread: UploadThread) {
  const controller = new AbortController();
  inFlight.set(thread.key, controller);
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, LOAD_TIMEOUT_MS);
  const result = await runAtomCommand(
    appAtomRegistry,
    threadMessagesRead,
    {
      environmentId: thread.environmentId,
      input: {
        threadId: thread.threadId,
        fields: ["messages"],
        acceptPrunedOffWindowMessages: true,
      },
    },
    { reportFailure: false, reportDefect: false, signal: controller.signal },
  );
  clearTimeout(timer);
  inFlight.delete(thread.key);
  if (result._tag === "Success") {
    setEntry(thread.key, {
      status: "ready",
      stamp: thread.stamp,
      uploads: extractThreadUploads(result.value.messages),
    });
  } else if (timedOut || !isAtomCommandInterrupted(result)) {
    setEntry(thread.key, { status: "failed", stamp: thread.stamp, failedAt: Date.now() });
  }
  pump();
}

function abortUnwanted() {
  for (const [key, controller] of inFlight) {
    let stillWanted = false;
    for (const threads of wanted.values()) {
      if (threads.some((thread) => thread.key === key)) {
        stillWanted = true;
        break;
      }
    }
    if (!stillWanted) controller.abort();
  }
}

function requestThreadUploads(threads: readonly UploadThread[]): () => void {
  const id = Symbol("recent-uploads");
  wanted.set(id, threads);
  pump();
  return () => {
    wanted.delete(id);
    // A re-render that swaps the request registers the new one first, so its reads carry on.
    queueMicrotask(abortUnwanted);
  };
}

export function useRecentUploads(input: {
  readonly scope: RecentUploadsScope;
  readonly environmentId: EnvironmentId | null;
  readonly projectId: ProjectId | null;
  readonly threadLimit: number;
}) {
  const threads = useAtomValue(uploadThreadsAtom);
  const loaded = useSyncExternalStore(subscribeEntries, readEntries, readEntries);
  const project =
    input.environmentId === null || input.projectId === null
      ? null
      : scopeProjectRef(input.environmentId, input.projectId);
  const picked = pickRecentThreads(threads, {
    scope: input.scope,
    project,
    limit: input.threadLimit,
  });
  const selected = picked.threads;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers the picked threads with the session loader outside React, and withdraws them on unmount so a sent message never waits behind gallery reads
  useEffect(() => requestThreadUploads(selected), [selected]);
  return {
    threads: selected,
    hasMoreThreads: picked.hasMore,
    ...collectRecentUploads(selected, loaded),
  };
}
