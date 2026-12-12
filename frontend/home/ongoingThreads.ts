import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  isAtomCommandOutcomeUnknown,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { CommandId, type OrchestrationV2Command, type ThreadId } from "@t3tools/contracts";

/** Stored in the thread's server-side tags, so every client of that server sees the mark. */
export const ONGOING_THREAD_TAG = "ongoing";

// Optional so partial shells (menu tests, previews) read as untagged instead of throwing.
type TaggedThread = {
  readonly source?: { readonly tags?: ReadonlyArray<string> | undefined } | undefined;
};

export function hasOngoingTag(thread: TaggedThread): boolean {
  return thread.source?.tags?.includes(ONGOING_THREAD_TAG) === true;
}

/** A settled thread keeps its tag but never reads as ongoing. */
export function isThreadOngoing(
  thread: TaggedThread & Pick<EnvironmentThreadShell, "settledOverride">,
): boolean {
  return thread.settledOverride !== "settled" && hasOngoingTag(thread);
}

export function ongoingTagCommand(
  threadId: ThreadId,
  ongoing: boolean,
  commandId: string,
): OrchestrationV2Command {
  return {
    type: "thread.tag.set",
    commandId: CommandId.make(commandId),
    threadId,
    tag: ONGOING_THREAD_TAG,
    tagged: ongoing,
  };
}

export type SetThreadOngoingOutcome =
  | { readonly _tag: "TagFailed"; readonly error: unknown }
  /**
   * The reply was lost, so the server may or may not have applied the change. A dropped connection
   * surfaces either as a transport error or, when the session closes first, as a bare interrupt;
   * nothing passes this dispatch an abort signal, so an interrupt is never the owner cancelling.
   * Auto-settle was not touched either way.
   */
  | { readonly _tag: "TagUnconfirmed"; readonly ongoing: boolean }
  /** The tag is set; auto-settle is still on, so the thread can still drift into Settled. */
  | { readonly _tag: "AutoSettleFailed"; readonly error: unknown }
  | {
      readonly _tag: "Done";
      readonly autoSettle: "turned-off" | "already-off" | "unsupported" | "unchanged";
    };

type CommandResult = AtomCommandResult<unknown, unknown>;

/**
 * Marking also switches the thread's auto-settle off, because the server's inactivity sweep only
 * spares pinned threads and threads that opted out. The tag goes first, so a failed mark never
 * leaves auto-settle changed on its own. Clearing leaves auto-settle as it is.
 */
export async function setThreadOngoing(input: {
  readonly ongoing: boolean;
  readonly autoSettleDisabled: boolean;
  readonly supportsAutoSettleOptOut: boolean;
  readonly setTag: (ongoing: boolean) => Promise<CommandResult>;
  readonly disableAutoSettle: () => Promise<CommandResult>;
  /** Injected in tests; a real lost reply needs a live connection to produce. */
  readonly isOutcomeUnknown?: (result: CommandResult) => boolean;
}): Promise<SetThreadOngoingOutcome> {
  const tagged = await input.setTag(input.ongoing);
  if (tagged._tag === "Failure") {
    return isAtomCommandInterrupted(tagged) ||
      (input.isOutcomeUnknown ?? isAtomCommandOutcomeUnknown)(tagged)
      ? { _tag: "TagUnconfirmed", ongoing: input.ongoing }
      : { _tag: "TagFailed", error: squashAtomCommandFailure(tagged) };
  }
  if (!input.ongoing) return { _tag: "Done", autoSettle: "unchanged" };
  if (!input.supportsAutoSettleOptOut) return { _tag: "Done", autoSettle: "unsupported" };
  if (input.autoSettleDisabled) return { _tag: "Done", autoSettle: "already-off" };
  const optedOut = await input.disableAutoSettle();
  // An interrupted opt-out is reported too: the mark landed, auto-settle may still be on.
  return optedOut._tag === "Failure"
    ? { _tag: "AutoSettleFailed", error: squashAtomCommandFailure(optedOut) }
    : { _tag: "Done", autoSettle: "turned-off" };
}
