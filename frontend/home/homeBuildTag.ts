// oxlint-disable-next-line effecttsgo/node-builtin-import -- Vite reads the fork base before the application runtime exists.
import * as NodeChildProcess from "node:child_process";

// Upstream APP_VERSION falls back to the package manifest on nightly tags.
// Follow the fork's first-parent history so local commits retain their upstream base.
export function readHomeBuildVersion(repoRoot: string) {
  try {
    const tag = NodeChildProcess.execFileSync(
      "git",
      ["describe", "--tags", "--first-parent", "--abbrev=0", "--match", "v[0-9]*"],
      { cwd: repoRoot, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
    ).trim();
    return /^v\d+\.\d+\.\d+(?:-nightly\.\d+\.\d+)?$/.test(tag) ? tag.slice(1) : "";
  } catch {
    return "";
  }
}
