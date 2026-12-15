import { randomBytes } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

// This is independent of any T3 app or provider profile. Never put a key in a source checkout.
export function summaryDirectory() {
  if (process.platform !== "darwin") throw new Error("Optional thread summaries require macOS.");
  return join(realpathSync(homedir()), "Library", "Application Support", "Golden Spring Public");
}

function assertPrivate(path: string, folder: boolean) {
  const info = lstatSync(path);
  if (
    (folder ? !info.isDirectory() : !info.isFile() || info.nlink !== 1) ||
    realpathSync(path) !== path ||
    info.uid !== process.getuid?.() ||
    (info.mode & 0o077) !== 0
  )
    throw new Error("Expected an owner-only, non-linked summary installation.");
}

export function readPairing() {
  const base = summaryDirectory();
  assertPrivate(base, true);
  const file = join(base, "summary.key");
  assertPrivate(file, false);
  const key = readFileSync(file);
  if (key.length !== 32) throw new Error("Invalid pairing file. Restore the original key.");
  return key;
}

// The build creates a key only on an explicit --summaries request. Subsequent installs
// reuse the same key to keep saved summaries readable. Never replace a broken file.
export function preparePrivateOutput(): string {
  const base = summaryDirectory();
  mkdirSync(base, { mode: 0o700, recursive: true });
  assertPrivate(base, true);
  try {
    writeFileSync(join(base, "summary.key"), randomBytes(32), { flag: "wx", mode: 0o600 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  }
  readPairing();
  return base;
}

export function pairBuild(output: string) {
  const base = summaryDirectory();
  if (!output.startsWith(base + "/") || output.slice(base.length + 1).includes("/"))
    throw new Error("Expected a fresh private output directory.");
  assertPrivate(output, true);
  const bootstrap = join(output, ".well-known");
  mkdirSync(bootstrap, { mode: 0o700 });
  writeFileSync(join(bootstrap, "spring-summary.bin"), readPairing(), { mode: 0o600, flag: "wx" });
}
