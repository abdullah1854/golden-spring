/**
 * Build the optional frontend from an exact, published upstream revision.
 * No desktop settings, conversations or credentials are read by this script.
 * Review the patch and upstream dependency install scripts before running it.
 */
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const upstream = "https://github.com/pingdotgg/t3code.git";
const tag = "v0.1.16-nightly.20261210.6030";
const revision = "55b977f806d2c55731f7b7b85b34e3b2659b7580";
const here = import.meta.dirname;
const outputRoot = resolve(here, "..", "builds");
const patch = join(here, "changes.patch");
const source = join(here, "home");
const env: NodeJS.ProcessEnv = {};
// Forward the tools' normal OS environment, never the caller's app build flags.
for (const [key, value] of Object.entries(process.env)) {
  if (
    /^(path|home|user|lang|lc_all|term|tmpdir|tmp|temp|userprofile|systemroot|comspec|pathext|appdata|localappdata|programfiles|programfiles\(x86\)|programdata|xdg_cache_home|xdg_config_home|volta_home|pnpm_home|vp_home|mise_data_dir|https?_proxy|no_proxy|node_extra_ca_certs)$/i.test(
      key,
    )
  ) {
    env[key] = value;
  }
}
env.GIT_TERMINAL_PROMPT = "0";
env.T3CODE_WEB_SOURCEMAP = "0";
const run = (cwd: string, program: string, args: string[]) => {
  execFileSync(program, args, { cwd, env, stdio: "inherit", windowsHide: true });
};
function assertFile(rel: string) {
  const file = join(here, rel);
  if (!lstatSync(file).isFile()) throw new Error("Expected a regular file at " + rel);
  return file;
}
if (process.argv.length !== 2) throw new Error("Usage: node frontend/build.ts");
if (!lstatSync(source).isDirectory() || !lstatSync(join(here, "identity")).isDirectory())
  throw new Error("Missing frontend source");
assertFile("changes.patch");
const mark = assertFile("identity/Mark.tsx");
const icon = assertFile("identity/spring.svg");
const files = readdirSync(source);
for (const file of files) {
  if (!/^[a-z][a-z0-9.]*\.(tsx?|css)$/i.test(file))
    throw new Error("Unexpected frontend source file: " + file);
  assertFile("home/" + file);
}
if (existsSync(outputRoot) && !lstatSync(outputRoot).isDirectory())
  throw new Error("The builds path must be a regular directory");
const workspace = mkdtempSync(join(tmpdir(), "golden-spring-"));
try {
  run(workspace, "git", ["--version"]);
  run(workspace, "vp", ["--version"]);
  console.log("Fetching the pinned T3 Code source " + tag);
  run(workspace, "git", [
    "-c",
    "core.autocrlf=false",
    "clone",
    "--quiet",
    "--depth=1",
    "--single-branch",
    "--branch",
    tag,
    upstream,
    "source",
  ]);
  const root = join(workspace, "source");
  const rev = execFileSync("git", ["rev-parse", "HEAD"], {
    env,
    cwd: root,
    encoding: "utf8",
  }).trim();
  if (rev !== revision) throw new Error("The upstream tag no longer points to the reviewed commit");
  const web = join(root, "apps/web");
  run(root, "git", ["apply", "--check", patch]);
  run(root, "git", ["apply", patch]);
  const destination = join(web, "src/components/home");
  mkdirSync(destination);
  for (const file of files) copyFileSync(join(source, file), join(destination, file));
  copyFileSync(mark, join(web, "src/components/T3Wordmark.tsx"));
  mkdirSync(join(web, "spring-static"));
  copyFileSync(icon, join(web, "spring-static/spring.svg"));
  run(root, "vp", ["install", "--frozen-lockfile"]);
  run(web, "vp", ["build"]);
  const dist = join(web, "dist");
  const index = readFileSync(join(dist, "index.html"), "utf8");
  if (
    !index.includes("Golden Spring") ||
    !index.includes("spring.svg") ||
    !existsSync(join(dist, "third-party-licenses.json"))
  )
    throw new Error("Missing frontend title, icon or notices");
  const built = readdirSync(dist, { recursive: true, encoding: "utf8" });
  if (
    built.some(
      (name) =>
        name.endsWith(".map") || name.includes("apple-touch-icon") || name.includes(".well-known"),
    )
  )
    throw new Error("Unexpected source maps or upstream brand assets in output");
  if (!existsSync(outputRoot)) mkdirSync(outputRoot);
  const output = mkdtempSync(join(outputRoot, tag + "-"));
  cpSync(dist, output, { recursive: true, errorOnExist: true, force: false });
  copyFileSync(assertFile("LICENSE.upstream"), join(output, "LICENSE.upstream"));
  copyFileSync(join(here, "..", "LICENSE"), join(output, "LICENSE.golden-spring"));
  console.log("\nBuilt Golden Spring. Keep this folder while it is in use.\n" + output);
  console.log(
    "In the desktop app choose View → Use Custom Frontend… and select that folder if you trust its contents.",
  );
} finally {
  // This temporary directory was created by the current run, never supplied by the caller.
  rmSync(workspace, { recursive: true, force: true, maxRetries: 3 });
}
