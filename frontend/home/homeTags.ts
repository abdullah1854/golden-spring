import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  isAtomCommandOutcomeUnknown,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { CommandId, type OrchestrationV2Command, type ThreadId } from "@t3tools/contracts";

/** Stored in the thread's server-side tags, like the Ongoing mark, so every client sees it. */
export const HOME_BRIEF_TAG = "home-brief";

// Optional so partial shells (menu tests, previews) read as untagged instead of throwing.
type TaggedThread = {
  readonly source?: { readonly tags?: ReadonlyArray<string> | undefined } | undefined;
};

export function hasThreadTag(thread: TaggedThread, tag: string): boolean {
  return thread.source?.tags?.includes(tag) === true;
}

export function hasHomeBriefTag(thread: TaggedThread): boolean {
  return hasThreadTag(thread, HOME_BRIEF_TAG);
}

export function threadTagCommand(
  threadId: ThreadId,
  tag: string,
  tagged: boolean,
  commandId: string,
): OrchestrationV2Command {
  return { type: "thread.tag.set", commandId: CommandId.make(commandId), threadId, tag, tagged };
}

export type SetThreadTagOutcome =
  | { readonly _tag: "Done" }
  | { readonly _tag: "TagFailed"; readonly error: unknown }
  /** The reply was lost, so the server may or may not have applied the change. */
  | { readonly _tag: "TagUnconfirmed"; readonly tagged: boolean };

type CommandResult = AtomCommandResult<unknown, unknown>;

/** Sets or clears one tag and nothing else; the Ongoing mark has its own, which also opts out of auto-settle. */
export async function setThreadTag(input: {
  readonly tagged: boolean;
  readonly setTag: (tagged: boolean) => Promise<CommandResult>;
  /** Injected in tests; a real lost reply needs a live connection to produce. */
  readonly isOutcomeUnknown?: (result: CommandResult) => boolean;
}): Promise<SetThreadTagOutcome> {
  const result = await input.setTag(input.tagged);
  if (result._tag !== "Failure") return { _tag: "Done" };
  return isAtomCommandInterrupted(result) ||
    (input.isOutcomeUnknown ?? isAtomCommandOutcomeUnknown)(result)
    ? { _tag: "TagUnconfirmed", tagged: input.tagged }
    : { _tag: "TagFailed", error: squashAtomCommandFailure(result) };
}
