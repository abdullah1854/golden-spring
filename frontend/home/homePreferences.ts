const promptsKey = "t3code:home:quick-prompts:v1";
const defaults = [
  "Summarize what changed today in this project",
  "Review my uncommitted changes",
  "What should I do next here?",
];

export function readHomePreference(key: string) {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writeHomePreference(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // A private window can keep the change for this visit.
  }
}

export function decodeQuickPrompts(raw: string | null): string[] {
  try {
    const value: unknown = raw === null ? null : JSON.parse(raw);
    if (
      Array.isArray(value) &&
      value.every((item): item is string => typeof item === "string" && item.trim().length > 0)
    )
      return [...new Set(value)];
  } catch {
    // Old or malformed preferences fall back to the built-in prompts.
  }
  return [...defaults];
}

export const readQuickPrompts = () => decodeQuickPrompts(readHomePreference(promptsKey));
export const saveQuickPrompts = (prompts: string[]) =>
  writeHomePreference(promptsKey, JSON.stringify(prompts));

const autoFiledKey = "t3code:home:auto-filed-threads:v1";
const autoFileOptInKey = "golden-spring:auto-file-opt-in:v1";
/**
 * The newest 1,000 handled threads. A recurring task's thread can be filed for as long as it runs,
 * so one seen loose in the filing window moves to the newest end (`refreshThreadKeys`).
 */
export const AUTO_FILED_KEY_LIMIT = 1_000;

export function decodeThreadKeys(raw: string | null): string[] {
  try {
    const value: unknown = raw === null ? null : JSON.parse(raw);
    if (Array.isArray(value)) return value.filter((item) => typeof item === "string");
  } catch {
    // A malformed list starts over; at worst a thread taken out of a group is filed again.
  }
  return [];
}

/** `keys` appended to `stored`, without repeats, keeping the newest `limit`. */
export function appendThreadKeys(
  stored: readonly string[],
  keys: Iterable<string>,
  limit = AUTO_FILED_KEY_LIMIT,
): string[] {
  return [...new Set([...stored, ...keys])].slice(-limit);
}

/**
 * `keys` moved or added to the newest end of `stored`, keeping the newest `limit`. Null when they
 * already end it, so a pass that changes nothing writes nothing.
 */
export function refreshThreadKeys(
  stored: readonly string[],
  keys: Iterable<string>,
  limit = AUTO_FILED_KEY_LIMIT,
): string[] | null {
  const moved = new Set(keys);
  if (moved.size === 0) return null;
  const tail = new Set(stored.slice(-moved.size));
  if (tail.size === moved.size && [...moved].every((key) => tail.has(key))) return null;
  return [...stored.filter((key) => !moved.has(key)), ...moved].slice(-limit);
}

/** Threads this device filed into a group, or saw in one, so it never files them again. */
export const readAutoFiledThreadKeys = () => decodeThreadKeys(readHomePreference(autoFiledKey));
export const saveAutoFiledThreadKeys = (keys: readonly string[]) =>
  writeHomePreference(autoFiledKey, JSON.stringify(keys));

// A second device must not re-file loose conversations its owner left that way elsewhere.
// Keep the original 48-hour policy on devices which already track their filing history.
const firstUseKey = "golden-spring:auto-file-since:v1";
export function autoFileSince(now: number): number {
  const saved = readHomePreference(firstUseKey);
  if (saved !== null && Number.isFinite(Number(saved)) && Number(saved) > 0) return Number(saved);
  if (readHomePreference(autoFiledKey) !== null) return 0;
  writeHomePreference(firstUseKey, String(now));
  return now;
}

export const readAutoFileEnabled = () => readHomePreference(autoFileOptInKey) === "1";
export const saveAutoFileEnabled = (enabled: boolean) =>
  writeHomePreference(autoFileOptInKey, enabled ? "1" : "0");
