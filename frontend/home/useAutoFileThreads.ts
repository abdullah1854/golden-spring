import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { filterVisibleThreadListThreads } from "@t3tools/client-runtime/state/thread-list";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts";
import { msg, part, plural } from "gt-react";
import { useEffect } from "react";
import { create } from "zustand";

import { useStableCallback } from "../../hooks/useStableCallback";
import { m } from "../../i18n/messages";
import {
  useAllEnvironmentProjectSnapshotsReady,
  useAllEnvironmentShellsBootstrapped,
  useDelegatedUnderParent,
  useQuietThreadShells,
  useServerConfigs,
} from "../../state/entities";
import { useConnectedEnvironmentIds } from "../../state/environments";
import { useEnvironmentsWithScope } from "../../state/session";
import { threadEnvironment } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import type { Project } from "../../types";
import { toastManager } from "../ui/toast";
import {
  AUTO_FILE_WINDOW_MS,
  autoFileThreadKey,
  newlyGroupedKeys,
  planAutoFiling,
  rememberedLooseKeys,
  type AutoFilePlan,
} from "./autoFileThreads.logic";
import {
  appendThreadKeys,
  autoFileSince,
  readAutoFiledThreadKeys,
  readAutoFileEnabled,
  refreshThreadKeys,
  saveAutoFiledThreadKeys,
  saveAutoFileEnabled,
} from "./homePreferences";

type Thread = EnvironmentThreadShell;
type Plan = AutoFilePlan<Thread>;

// The command the "Add to group" menu sends through useSetThreadGroups; called directly here
// because the filer needs each thread's outcome for its toast.
const useSetGroupCommand = () =>
  useOrchestrationCommand(threadEnvironment.setGroup, { reportFailure: false });
type SetGroup = ReturnType<typeof useSetGroupCommand>;

const useAutoFileStore = create<{ readonly enabled: boolean }>(() => ({
  enabled: readAutoFileEnabled(),
}));

export const useAutoFileEnabled = () => useAutoFileStore((state) => state.enabled);

export function setAutoFileEnabled(enabled: boolean) {
  saveAutoFileEnabled(enabled);
  useAutoFileStore.setState({ enabled });
}

function rememberHandled(keys: readonly string[]) {
  if (keys.length > 0) saveAutoFiledThreadKeys(appendThreadKeys(readAutoFiledThreadKeys(), keys));
}

// One write at a time across the automatic filer, the palette's run and Undo, so a burst of new
// threads never sends overlapping commands.
let pendingTasks = 0;
let queue: Promise<unknown> = Promise.resolve();
function exclusive<T>(task: () => Promise<T>): Promise<T> {
  pendingTasks += 1;
  const run = queue.then(task).finally(() => {
    pendingTasks -= 1;
  });
  queue = run.catch(() => undefined);
  return run;
}

// Held in memory too, so a storage failure can never file a thread twice. A failed thread is
// not tried again on its own this session; the palette's run may retry it.
const filedThisSession = new Set<string>();
const failedThisSession = new Set<string>();

async function fileThread(setGroup: SetGroup, plan: Plan): Promise<boolean> {
  const key = autoFileThreadKey(plan.thread);
  const result = await setGroup({
    environmentId: plan.thread.environmentId,
    // Refused when the thread joined a group meanwhile, so the filer never moves a grouped thread.
    input: { threadId: plan.thread.id, group: plan.group, expectedGroup: null },
  });
  if (result._tag === "Failure") {
    failedThisSession.add(key);
    return false;
  }
  filedThisSession.add(key);
  rememberHandled([key]);
  return true;
}

function handledKeys(
  stored: readonly string[],
  ...extra: ReadonlyArray<Iterable<string>>
): Set<string> {
  const handled = new Set([...stored, ...filedThisSession]);
  for (const keys of extra) for (const key of keys) handled.add(key);
  return handled;
}

// New threads that arrive together share one toast, so a backlog reads as one quiet notice.
let announced: { readonly id: string; readonly plans: readonly Plan[] } | null = null;
let nextToastId = 0;

function announceFiled(setGroup: SetGroup, plan: Plan) {
  const plans = [...(announced?.plans ?? []), plan];
  const id = announced?.id ?? `home-auto-file-${(nextToastId += 1)}`;
  announced = { id, plans };
  toastManager.add({
    id,
    type: "info",
    priority: "low",
    title:
      plans.length === 1
        ? m(msg`Filed into ${{ group: plan.group.name }}`)
        : m(msg`Filed ${{ count: plans.length }} new threads into their groups`),
    description: plans.length === 1 ? plan.thread.title : undefined,
    onClose: () => {
      if (announced?.id === id) announced = null;
    },
    actionProps: {
      children: m(msg("Undo")),
      onClick: () => {
        toastManager.close(id);
        void exclusive(() => takeBackOut(setGroup, plans));
      },
    },
  });
}

async function takeBackOut(setGroup: SetGroup, plans: readonly Plan[]) {
  const results = [];
  for (const { thread, group } of plans) {
    // The thread stays in the filed list, so it is never filed again.
    results.push(
      await setGroup({
        environmentId: thread.environmentId,
        input: { threadId: thread.id, group: null, expectedGroup: group },
      }),
    );
  }
  const failed = results.find((result) => result._tag === "Failure");
  if (failed) {
    toastManager.add({
      type: "error",
      title: m(msg("Could not take the thread back out of its group")),
      description:
        thrownErrorMessage(squashAtomCommandFailure(failed), m) ??
        m(msg("Check the connection and try again.")),
    });
  }
}

type FileUngroupedResult = { readonly filed: number; readonly leftAlone: number };
let registeredFileUngrouped: (() => Promise<FileUngroupedResult>) | null = null;

/** The palette's one-off run. Null when no sidebar is mounted to supply the projects. */
export function fileUngroupedThreadsNow(): Promise<FileUngroupedResult> | null {
  return registeredFileUngrouped?.() ?? null;
}

export function describeFileUngroupedResult(result: FileUngroupedResult) {
  const { filed, leftAlone } = result;
  return {
    title:
      filed === 0
        ? m(msg("No threads were filed"))
        : m(
            msg`${plural(
              { count: filed },
              {
                one: part`Filed ${{ count: filed }} thread into its group`,
                other: part`Filed ${{ count: filed }} threads into their groups`,
              },
            )}`,
          ),
    description:
      leftAlone === 0
        ? undefined
        : m(
            msg`${plural(
              { count: leftAlone },
              {
                one: part`Left ${{ count: leftAlone }} ungrouped thread alone`,
                other: part`Left ${{ count: leftAlone }} ungrouped threads alone`,
              },
            )}`,
          ),
  };
}

/**
 * Files a new ungrouped thread into the group its project's threads live in, or an automated one
 * with no such group into Automated, one at a time once every machine's threads and projects have
 * loaded. Never moves a grouped thread or files one twice, so one taken back out stays out.
 */
export function useAutoFileThreads(input: {
  /** The sidebar's logical project of each `environmentId:projectId`, shared across machines. */
  readonly projectKeys: ReadonlyMap<string, string>;
  readonly projects: ReadonlyMap<string, Project>;
}) {
  const { projectKeys, projects } = input;
  const threads = useQuietThreadShells();
  const delegatedUnderParent = useDelegatedUnderParent();
  const shellsReady = useAllEnvironmentShellsBootstrapped();
  const projectsReady = useAllEnvironmentProjectSnapshotsReady();
  const serverConfigs = useServerConfigs();
  const connectedEnvironmentIds = useConnectedEnvironmentIds();
  const operable = useEnvironmentsWithScope(
    connectedEnvironmentIds.map((environmentId) => ({ environmentId })),
    AuthOrchestrationOperateScope,
  );
  const enabled = useAutoFileEnabled();
  const setGroup = useSetGroupCommand();

  const listed = filterVisibleThreadListThreads(threads, { delegatedUnderParent });
  const projectKeyOf = (thread: Thread) => {
    const key = `${thread.environmentId}:${thread.projectId}`;
    const project = projects.get(key);
    // The "No project" scratch space is not a project, and an unknown project cannot be matched.
    if (project === undefined || project.isScratch) return null;
    return projectKeys.get(key) ?? null;
  };
  const canFile = (thread: Thread) =>
    operable.has(thread.environmentId) &&
    serverConfigs.get(thread.environmentId)?.settings?.threadGroupsEnabled === true;
  const ready = shellsReady && projectsReady;

  const fileUngrouped = useStableCallback(() =>
    exclusive(async (): Promise<FileUngroupedResult> => {
      const { plans, considered } = planAutoFiling({
        threads: listed,
        projectKeyOf,
        handled: handledKeys(readAutoFiledThreadKeys()),
        canFile,
        createdAfterMs: null,
        includeSettled: true,
        projectGroupsOnly: true,
      });
      let filed = 0;
      for (const plan of plans) {
        if (await fileThread(setGroup, plan)) filed += 1;
      }
      return { filed, leftAlone: considered - filed };
    }),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers this sidebar's projects for the palette's one-off filing run
  useEffect(() => {
    registeredFileUngrouped = fileUngrouped;
    return () => {
      if (registeredFileUngrouped === fileUngrouped) registeredFileUngrouped = null;
    };
  }, [fileUngrouped]);

  // Called only from the effect and the drain below, never during render.
  const planNext = (): Plan | undefined => {
    const now = Date.now();
    const createdAfterMs = Math.max(now - AUTO_FILE_WINDOW_MS, autoFileSince(now));
    const stored = readAutoFiledThreadKeys();
    const handled = handledKeys(stored, failedThisSession);
    // A thread seen in a group and later found outside it was taken out by the owner.
    const grouped = newlyGroupedKeys(listed, handled, createdAfterMs);
    const loose = rememberedLooseKeys(listed, new Set(stored), createdAfterMs);
    const kept = refreshThreadKeys(stored, [...loose, ...grouped]);
    if (kept !== null) saveAutoFiledThreadKeys(kept);
    for (const key of grouped) handled.add(key);
    return planAutoFiling({
      threads: listed,
      projectKeyOf,
      handled,
      canFile,
      createdAfterMs,
      includeSettled: false,
    }).plans[0];
  };
  const planLatest = useStableCallback(planNext);
  // Each filed or failed thread joins a handled set, so this ends.
  const drain = useStableCallback(async () => {
    for (let plan = planLatest(); plan !== undefined; plan = planLatest()) {
      if (!useAutoFileStore.getState().enabled) return;
      if (await fileThread(setGroup, plan)) announceFiled(setGroup, plan);
    }
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- writes new threads' groups to their machines' servers, one thread at a time, as the thread lists change
  useEffect(() => {
    if (!ready || !enabled || pendingTasks > 0 || planNext() === undefined) return;
    void exclusive(drain);
  }, [ready, enabled, planNext, drain]);
}

/** Mounted once by the sidebar; renders nothing, so its passes never redraw the list. */
export function AutoFileThreads(props: Parameters<typeof useAutoFileThreads>[0]) {
  useAutoFileThreads(props);
  return null;
}
