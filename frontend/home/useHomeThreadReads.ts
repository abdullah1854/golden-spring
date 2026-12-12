import {
  createEnvironmentRpcCommand,
  isAtomCommandInterrupted,
  runAtomCommand,
} from "@t3tools/client-runtime/state/runtime";
import {
  ORCHESTRATION_V2_WS_METHODS,
  type OrchestrationV2ThreadProjection,
} from "@t3tools/contracts";
import { useEffect, useState, useSyncExternalStore } from "react";

import { connectionAtomRuntime } from "../../connection/runtime";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { latestBrief, type HomeBrief } from "./homeBrief.logic";
import {
  failedThreadRead,
  latestVisibleExcerpt,
  threadReadNeeded,
  threadReadTargetsKey,
  type ThreadExcerpt,
  type ThreadReadEntry,
  type ThreadReadTarget,
} from "./homeThreadReads.logic";

const LOAD_CONCURRENCY = 2;
const LOAD_TIMEOUT_MS = 20_000;
const RETRY_FAILED_AFTER_MS = 60_000;

type ProjectionField = "messages" | "runs";

/** One-shot reads of a thread's latest bounded window, as the uploads gallery makes; nothing stays subscribed. */
const ongoingMessagesRead = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "home:ongoing:latest-message",
  tag: ORCHESTRATION_V2_WS_METHODS.getThreadProjection,
});
const briefMessagesRead = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "home:brief:latest-message",
  tag: ORCHESTRATION_V2_WS_METHODS.getThreadProjection,
});

/** A session cache of one derived value per thread, read again only when its target's stamp moves. */
function createThreadReadCache<T>(options: {
  readonly command: typeof ongoingMessagesRead;
  readonly fields: readonly ProjectionField[];
  readonly derive: (projection: OrchestrationV2ThreadProjection) => T;
}) {
  let entries: ReadonlyMap<string, ThreadReadEntry<T>> = new Map();
  const listeners = new Set<() => void>();
  const wanted = new Map<symbol, readonly ThreadReadTarget[]>();
  const inFlight = new Map<string, AbortController>();

  const setEntry = (key: string, entry: ThreadReadEntry<T>) => {
    const next = new Map(entries);
    next.set(key, entry);
    entries = next;
    for (const listener of listeners) listener();
  };

  const nextTarget = (nowMs: number) => {
    for (const targets of wanted.values()) {
      for (const target of targets) {
        if (inFlight.has(target.key)) continue;
        if (threadReadNeeded(entries.get(target.key), target, nowMs, RETRY_FAILED_AFTER_MS)) {
          return target;
        }
      }
    }
    return undefined;
  };

  const load = async (target: ThreadReadTarget) => {
    const controller = new AbortController();
    inFlight.set(target.key, controller);
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, LOAD_TIMEOUT_MS);
    const result = await runAtomCommand(
      appAtomRegistry,
      options.command,
      {
        environmentId: target.environmentId,
        input: {
          threadId: target.threadId,
          fields: [...options.fields],
          acceptPrunedOffWindowMessages: true,
        },
      },
      { reportFailure: false, reportDefect: false, signal: controller.signal },
    );
    clearTimeout(timer);
    inFlight.delete(target.key);
    if (result._tag === "Success") {
      setEntry(target.key, {
        status: "ready",
        stamp: target.stamp,
        value: options.derive(result.value),
      });
    } else if (timedOut || !isAtomCommandInterrupted(result)) {
      setEntry(target.key, failedThreadRead(entries.get(target.key), target.stamp, Date.now()));
    }
    pump();
  };

  const pump = () => {
    while (inFlight.size < LOAD_CONCURRENCY) {
      const target = nextTarget(Date.now());
      if (target === undefined) return;
      void load(target);
    }
  };

  const abortUnwanted = () => {
    for (const [key, controller] of inFlight) {
      let stillWanted = false;
      for (const targets of wanted.values()) {
        if (targets.some((target) => target.key === key)) stillWanted = true;
      }
      if (!stillWanted) controller.abort();
    }
  };

  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    read: () => entries,
    request(targets: readonly ThreadReadTarget[]) {
      const id = Symbol("home-thread-reads");
      wanted.set(id, targets);
      pump();
      return () => {
        wanted.delete(id);
        // A re-render that swaps the request registers the new one first, so its reads carry on.
        queueMicrotask(abortUnwanted);
      };
    },
  };
}

const ongoingExcerpts = createThreadReadCache<ThreadExcerpt | null>({
  command: ongoingMessagesRead,
  fields: ["messages"],
  derive: (projection) => latestVisibleExcerpt(projection.messages),
});

const briefs = createThreadReadCache<HomeBrief | null>({
  command: briefMessagesRead,
  fields: ["messages", "runs"],
  derive: (projection) => latestBrief(projection.messages, projection.runs),
});

function useThreadReads<T>(
  cache: ReturnType<typeof createThreadReadCache<T>>,
  targets: readonly ThreadReadTarget[],
) {
  const key = threadReadTargetsKey(targets);
  const [kept, setKept] = useState(() => ({ key, targets }));
  let current = kept;
  if (kept.key !== key) {
    current = { key, targets };
    setKept(current);
  }
  const requested = current.targets;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers the threads with the session loader outside React, and withdraws them on unmount so a sent message never waits behind Home's reads
  useEffect(() => cache.request(requested), [cache, requested]);
  return useSyncExternalStore(cache.subscribe, cache.read, cache.read);
}

/** Each ongoing thread's latest message, read once per send, run start and run end. */
export function useOngoingExcerpts(targets: readonly ThreadReadTarget[]) {
  return useThreadReads(ongoingExcerpts, targets);
}

const NO_TARGETS: readonly ThreadReadTarget[] = [];

/** The brief thread's latest brief, read once per finished run. */
export function useHomeBriefEntry(target: ThreadReadTarget | null) {
  const entries = useThreadReads(briefs, target === null ? NO_TARGETS : [target]);
  return target === null ? undefined : entries.get(target.key);
}
