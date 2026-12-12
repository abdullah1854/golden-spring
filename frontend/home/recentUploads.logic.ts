import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { filterVisibleThreadListThreads } from "@t3tools/client-runtime/state/thread-list";
import { resolveUserMessagePresentation } from "@t3tools/client-runtime/user-message";
import type {
  EnvironmentId,
  OrchestrationV2ConversationMessage,
  ProjectId,
  ScopedProjectRef,
  ThreadId,
} from "@t3tools/contracts";
import { filePreviewKind } from "@t3tools/shared/filePreview";
import { imageMimeType } from "@t3tools/shared/image";
import { videoMimeType } from "@t3tools/shared/video";
import * as DateTime from "effect/DateTime";

export type RecentUploadKind = "image" | "video" | "audio" | "file";
export type RecentUploadOrigin = "upload" | "agent";
export type RecentUploadsTab = "uploads" | "agent";
export type RecentUploadsType = "all" | RecentUploadKind;
export type RecentUploadsScope = "project" | "all";

export interface RecentUploadsView {
  readonly tab: RecentUploadsTab;
  readonly type: RecentUploadsType;
  readonly scope: RecentUploadsScope;
}

/** Threads read per visit; "View all" reads more. Each is one bounded snapshot read. */
export const RECENT_UPLOAD_THREAD_LIMIT = 12;
export const RECENT_UPLOAD_EXPANDED_THREAD_LIMIT = 36;
/** Two rows of the widest grid; narrower grids hide the overflow with CSS. */
export const RECENT_UPLOADS_COLLAPSED_LIMIT = 8;
const PROMPT_SEARCH_CHARS = 280;

export interface UploadThread {
  readonly key: string;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly projectId: ProjectId;
  readonly title: string;
  /** Latest user-role message; every upload and every file an agent sends moves it. */
  readonly stamp: string;
}

export interface ThreadUpload {
  readonly key: string;
  readonly attachmentId: string;
  readonly name: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly kind: RecentUploadKind;
  readonly origin: RecentUploadOrigin;
  readonly createdAt: string;
  readonly prompt: string;
}

export interface RecentUpload extends ThreadUpload {
  readonly thread: UploadThread;
}

export type ThreadUploadsEntry =
  | { readonly status: "ready"; readonly stamp: string; readonly uploads: readonly ThreadUpload[] }
  | { readonly status: "failed"; readonly stamp: string; readonly failedAt: number };

type UploadMessage = Pick<
  OrchestrationV2ConversationMessage,
  | "id"
  | "role"
  | "text"
  | "attachments"
  | "createdAt"
  | "createdBy"
  | "creationSource"
  | "scheduledTaskId"
  | "context"
>;

/** Threads that can hold uploads, most recent user-role message first. */
export function recentUploadThreads(
  shells: readonly EnvironmentThreadShell[],
): readonly UploadThread[] {
  const threads: UploadThread[] = [];
  for (const thread of filterVisibleThreadListThreads(
    shells.filter((shell) => shell.deletedAt === null && shell.delegatedFrom == null),
  )) {
    if (thread.latestUserMessageAt === null) continue;
    threads.push({
      key: scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)),
      environmentId: thread.environmentId,
      threadId: thread.id,
      projectId: thread.projectId,
      title: thread.title,
      stamp: thread.latestUserMessageAt,
    });
  }
  return threads.sort(
    (left, right) => right.stamp.localeCompare(left.stamp) || left.key.localeCompare(right.key),
  );
}

export function uploadThreadsKey(threads: readonly UploadThread[]): string {
  return threads
    .map(
      (thread) =>
        `${thread.key}\u0000${thread.stamp}\u0000${thread.projectId}\u0000${thread.title}`,
    )
    .join("\u0001");
}

export function pickRecentThreads(
  threads: readonly UploadThread[],
  options: {
    readonly scope: RecentUploadsScope;
    readonly project: ScopedProjectRef | null;
    readonly limit: number;
  },
): { readonly threads: readonly UploadThread[]; readonly hasMore: boolean } {
  const { project } = options;
  const inScope =
    options.scope === "project" && project !== null
      ? threads.filter(
          (thread) =>
            thread.environmentId === project.environmentId &&
            thread.projectId === project.projectId,
        )
      : threads;
  return { threads: inScope.slice(0, options.limit), hasMore: inScope.length > options.limit };
}

/** The extension shown under a file's icon, when it has a short one. */
export function uploadExtension(name: string): string | null {
  const dot = name.lastIndexOf(".");
  if (dot <= 0 || dot === name.length - 1) return null;
  const extension = name.slice(dot + 1);
  return extension.length <= 5 && /^[a-z0-9]+$/i.test(extension) ? extension.toUpperCase() : null;
}

export function classifyUpload(attachment: {
  readonly type: string;
  readonly name: string;
  readonly mimeType: string;
}): RecentUploadKind | null {
  if (attachment.type === "image") return "image";
  if (attachment.type !== "file") return null;
  if (imageMimeType(attachment) !== null) return "image";
  if (videoMimeType(attachment) !== null) return "video";
  return filePreviewKind(attachment) === "audio" ? "audio" : "file";
}

/** The timeline's own attribution: the person (or a guest) uploaded it, or an agent sent it. */
export function uploadOrigin(message: UploadMessage): RecentUploadOrigin | null {
  if (message.role === "assistant") return "agent";
  if (message.role !== "user") return null;
  const { attribution } = resolveUserMessagePresentation(message);
  if (attribution === null || attribution === "guest") return "upload";
  return attribution === "agent" ? "agent" : null;
}

function promptText(message: UploadMessage): string {
  const text =
    message.role === "user" ? resolveUserMessagePresentation(message).text : message.text;
  return text.replace(/\s+/g, " ").trim().slice(0, PROMPT_SEARCH_CHARS);
}

/** Each attachment once, from the first message that carried it. */
export function extractThreadUploads(messages: readonly UploadMessage[]): readonly ThreadUpload[] {
  const uploads: ThreadUpload[] = [];
  const seen = new Set<string>();
  for (const message of messages) {
    if (message.attachments.length === 0) continue;
    const origin = uploadOrigin(message);
    if (origin === null) continue;
    const createdAt = DateTime.formatIso(message.createdAt);
    let prompt: string | null = null;
    for (const attachment of message.attachments) {
      if (seen.has(attachment.id)) continue;
      // A long paste the composer turned into a file is not something the person uploaded.
      if (
        attachment.type === "file" &&
        "source" in attachment &&
        attachment.source?._tag === "pasted-text"
      )
        continue;
      const kind = classifyUpload(attachment);
      if (kind === null) continue;
      seen.add(attachment.id);
      prompt ??= promptText(message);
      uploads.push({
        key: `${message.id}:${attachment.id}`,
        attachmentId: attachment.id,
        name: attachment.name,
        mimeType: attachment.mimeType,
        sizeBytes: attachment.sizeBytes,
        kind,
        origin,
        createdAt,
        prompt,
      });
    }
  }
  return uploads;
}

export function threadNeedsUploads(
  entry: ThreadUploadsEntry | undefined,
  thread: Pick<UploadThread, "stamp">,
  nowMs: number,
  retryAfterMs: number,
): boolean {
  if (entry === undefined || entry.stamp !== thread.stamp) return true;
  return entry.status === "failed" && nowMs - entry.failedAt >= retryAfterMs;
}

/** Newest first, each stored file once. */
export function collectRecentUploads(
  threads: readonly UploadThread[],
  entries: ReadonlyMap<string, ThreadUploadsEntry>,
): {
  readonly uploads: readonly RecentUpload[];
  readonly loadedThreads: number;
  readonly pendingThreads: number;
  readonly failedThreads: number;
} {
  const uploads: RecentUpload[] = [];
  let loadedThreads = 0;
  let pendingThreads = 0;
  let failedThreads = 0;
  for (const thread of threads) {
    const entry = entries.get(thread.key);
    if (entry === undefined || entry.stamp !== thread.stamp) {
      // An older answer still shows while the thread reloads.
      if (entry?.status === "ready") {
        for (const upload of entry.uploads) uploads.push({ ...upload, thread });
      }
      pendingThreads++;
      continue;
    }
    if (entry.status === "failed") {
      failedThreads++;
      continue;
    }
    loadedThreads++;
    for (const upload of entry.uploads) uploads.push({ ...upload, thread });
  }
  // Stable, so files sent together keep the order they were attached in.
  uploads.sort(
    (left, right) =>
      right.createdAt.localeCompare(left.createdAt) ||
      left.thread.key.localeCompare(right.thread.key),
  );
  // A fork carries its source's attachments; show each stored file once, where it was used last.
  const seen = new Set<string>();
  const unique = uploads.filter((upload) => {
    const key = `${upload.thread.environmentId}:${upload.attachmentId}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return { uploads: unique, loadedThreads, pendingThreads, failedThreads };
}

export function hasAgentOutputs(uploads: readonly RecentUpload[]): boolean {
  return uploads.some((upload) => upload.origin === "agent");
}

/** The agent tab exists only while there is something in it. */
export function resolveUploadsTab(
  tab: RecentUploadsTab,
  uploads: readonly RecentUpload[],
): RecentUploadsTab {
  return tab === "agent" && hasAgentOutputs(uploads) ? "agent" : "uploads";
}

export function matchesUploadSearch(upload: RecentUpload, query: string): boolean {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (terms.length === 0) return true;
  const haystack = `${upload.name}\n${upload.prompt}\n${upload.thread.title}`.toLowerCase();
  return terms.every((term) => haystack.includes(term));
}

export function filterRecentUploads(
  uploads: readonly RecentUpload[],
  filters: {
    readonly tab: RecentUploadsTab;
    readonly type: RecentUploadsType;
    readonly query: string;
  },
): readonly RecentUpload[] {
  const origin: RecentUploadOrigin = filters.tab === "agent" ? "agent" : "upload";
  return uploads.filter(
    (upload) =>
      upload.origin === origin &&
      (filters.type === "all" || upload.kind === filters.type) &&
      matchesUploadSearch(upload, filters.query),
  );
}

export function visibleRecentUploads(
  uploads: readonly RecentUpload[],
  expanded: boolean,
): readonly RecentUpload[] {
  return expanded ? uploads : uploads.slice(0, RECENT_UPLOADS_COLLAPSED_LIMIT);
}

const DEFAULT_VIEW: RecentUploadsView = { tab: "uploads", type: "all", scope: "project" };
const TABS = new Set<string>(["uploads", "agent"]);
const TYPES = new Set<string>(["all", "image", "video", "audio", "file"]);
const SCOPES = new Set<string>(["project", "all"]);

export function decodeRecentUploadsView(raw: string | null): RecentUploadsView {
  let value: unknown = null;
  try {
    value = raw === null ? null : JSON.parse(raw);
  } catch {
    return DEFAULT_VIEW;
  }
  if (typeof value !== "object" || value === null) return DEFAULT_VIEW;
  const read = (key: string, allowed: ReadonlySet<string>, fallback: string) => {
    const field: unknown = Reflect.get(value, key);
    return typeof field === "string" && allowed.has(field) ? field : fallback;
  };
  return {
    tab: read("tab", TABS, DEFAULT_VIEW.tab) as RecentUploadsTab,
    type: read("type", TYPES, DEFAULT_VIEW.type) as RecentUploadsType,
    scope: read("scope", SCOPES, DEFAULT_VIEW.scope) as RecentUploadsScope,
  };
}
