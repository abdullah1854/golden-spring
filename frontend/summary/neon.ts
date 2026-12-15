import { spawn } from "node:child_process";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { once } from "node:events";

export const MODEL = "gemini-4-neon";
export class SummaryError extends Error {
  constructor(
    code:
      | "auth"
      | "model"
      | "runtime"
      | "timeout"
      | "cancelled"
      | "tools"
      | "invalid"
      | "large"
      | "busy"
      | "empty"
      | "quota"
      | "offline"
      | "bad_request",
  ) {
    super(code);
  }
}
type Option = {
  id: string;
  currentValue?: string;
  options?: { value?: string; options?: { value?: string }[] }[];
};
type Reply = {
  protocolVersion?: number;
  sessionId?: string;
  configOptions?: Option[];
  stopReason?: string;
  authMethods?: { id: string }[];
};

// Use the native Mac sign-in. The CLI handles its own authentication in a temporary working directory.
export async function askNeon(prompt: string, signal: AbortSignal): Promise<string> {
  if (signal.aborted) throw new SummaryError("cancelled");
  const base = await mkdtemp(join(tmpdir(), "golden-spring-neon-"));
  const cwd = join(base, "empty"),
    profile = join(base, "profile");
  const home = homedir();
  try {
    await Promise.all([mkdir(cwd, { mode: 0o700 }), mkdir(profile, { mode: 0o700 })]);
    const proc = spawn(
      join(home, ".local/bin/agy"),
      [
        "acp",
        "--gemini-dir",
        profile,
        "--app-data-dir",
        "antigravity-acp",
        "--include-default-customizations=false",
        "--sandbox",
        "--disable-telemetry",
      ],
      {
        cwd,
        env: {
          HOME: home,
          PATH: home + "/.local/bin:/usr/bin:/bin:/usr/sbin:/sbin",
          USER: process.env.USER,
          TMPDIR: tmpdir(),
          LANG: "en_US.UTF-8",
          GEMINI_HOME: profile,
          BROWSER: "/usr/bin/false",
          AGY_CLI_DISABLE_AUTO_UPDATE: "true",
        },
        stdio: ["pipe", "pipe", "ignore"],
      },
    );
    const closed = once(proc, "close").catch(() => undefined);
    const clients = new Map<
      number,
      { accept: (result: Reply) => void; reject: (error: Error) => void }
    >();
    let session: string | undefined,
      output = "",
      id = 0,
      failure: Error | undefined;
    const end = (cause: SummaryError) => {
      failure ??= cause;
      for (const p of clients.values()) p.reject(failure);
      clients.clear();
    };
    const abort = () => end(new SummaryError("cancelled"));
    const timer = setTimeout(() => end(new SummaryError("timeout")), 155000);
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) abort();
    proc.on("error", () => end(new SummaryError("runtime")));
    proc.stdin.on("error", () => end(new SummaryError("runtime")));
    proc.on("close", () => end(new SummaryError("runtime")));
    const send = (input: object) => {
      if (!proc.stdin.destroyed)
        proc.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...input }) + "\n");
    };
    const request = (method: string, params: object) =>
      new Promise<Reply>((accept, reject) => {
        if (failure) return reject(failure);
        clients.set(++id, { accept, reject });
        send({ id, method, params });
      });
    const lines = createInterface({ input: proc.stdout });
    lines.on("line", (raw) => {
      let m;
      try {
        m = JSON.parse(raw);
      } catch {
        return;
      }
      if (!m || typeof m !== "object") return;
      if (m.method) {
        if (m.id != null) {
          send({
            id: m.id,
            error: { code: -32601, message: "No tools or permissions for summarization." },
          });
          end(new SummaryError("tools"));
          return;
        }
        if (m.method !== "session/update" || !session || m.params?.sessionId !== session) return;
        const update = m.params.update;
        if (update?.sessionUpdate === "tool_call" || update?.sessionUpdate === "tool_call_update") {
          end(new SummaryError("tools"));
          return;
        }
        if (
          update?.sessionUpdate === "agent_message_chunk" &&
          update.content?.type === "text" &&
          typeof update.content.text === "string"
        ) {
          output += update.content.text;
          if (output.length > 30000) end(new SummaryError("invalid"));
        }
        return;
      }
      const waiter = clients.get(m.id);
      if (!waiter) return;
      clients.delete(m.id);
      if (m.error) {
        const message = String(m.error.message);
        waiter.reject(
          new SummaryError(
            /quota|resource.exhausted|rate.limit|429/i.test(message)
              ? "quota"
              : /auth|sign.?in|credentials/i.test(message)
                ? "auth"
                : /context length|too (long|large)|tokens exceed/i.test(message)
                  ? "large"
                  : "runtime",
          ),
        );
      } else waiter.accept(m.result ?? {});
    });
    try {
      const init = await request("initialize", {
        protocolVersion: 1,
        clientInfo: { name: "golden-spring", version: "1.1.0" },
        clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
      });
      if (init.protocolVersion !== 1 || !init.authMethods?.some((m) => m.id === "oauth-personal"))
        throw new SummaryError("runtime");
      await request("authenticate", { methodId: "oauth-personal" });
      const started = await request("session/new", { cwd, mcpServers: [] });
      session = started.sessionId;
      const option = started.configOptions?.find((o) => o.id === "model");
      if (
        !session ||
        !option?.options?.flatMap((o) => o.options ?? [o]).some((o) => o.value === MODEL)
      )
        throw new SummaryError("model");
      const selected = await request("session/set_config_option", {
        sessionId: session,
        configId: "model",
        value: MODEL,
      });
      if (selected.configOptions?.find((o) => o.id === "model")?.currentValue !== MODEL)
        throw new SummaryError("model");
      const result = await request("session/prompt", {
        sessionId: session,
        prompt: [{ type: "text", text: prompt }],
      });
      if (failure) throw failure;
      if (result.stopReason !== "end_turn" || !output.trim()) throw new SummaryError("invalid");
      return output.trim();
    } finally {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      if (session && failure) send({ method: "session/cancel", params: { sessionId: session } });
      proc.stdin.end();
      lines.close();
      if (proc.exitCode === null && proc.signalCode === null) proc.kill("SIGTERM");
      const stop = setTimeout(() => {
        if (proc.exitCode === null && proc.signalCode === null) proc.kill("SIGKILL");
      }, 3000);
      await closed;
      clearTimeout(stop);
    }
  } finally {
    await rm(base, { recursive: true, force: true });
  }
}
