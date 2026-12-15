import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { randomBytes, createCipheriv, createDecipheriv } from "node:crypto";
import { summarize, validateRecords } from "./summarize.ts";
import { SummaryError, MODEL } from "./neon.ts";

const origin = "t3code://app";
const address = "127.0.0.1";
const version = "golden-spring-summary-v1";
const maxBytes = 8 * 1024 * 1024;
const life = 60000;
export function createSummaryServer(key: Buffer) {
  if (key.length !== 32) throw new Error("Invalid summary key.");
  const seen = new Map<string, number>();
  let busy = false;
  function responseEnvelope(data: unknown, nonce: string) {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key, iv);
    cipher.setAAD(Buffer.from(version + ":result:" + nonce));
    return Buffer.concat([
      iv,
      cipher.update(JSON.stringify(data), "utf8"),
      cipher.final(),
      cipher.getAuthTag(),
    ]);
  }
  function decode(raw: Buffer) {
    if (raw.length < 29) throw Error("short");
    const iv = raw.subarray(0, 12);
    const nonce = iv.toString("hex");
    const now = Date.now();
    for (const [id, expires] of seen) if (now > expires) seen.delete(id);
    if (seen.has(nonce)) throw Error("reused");
    const cipher = createDecipheriv("aes-256-gcm", key, iv);
    cipher.setAuthTag(raw.subarray(-16));
    cipher.setAAD(Buffer.from(version + ":request"));
    const value = JSON.parse(
      Buffer.concat([cipher.update(raw.subarray(12, -16)), cipher.final()]).toString("utf8"),
    );
    if (!Number.isSafeInteger(value?.at) || Math.abs(value.at - now) > life) throw Error("expired");
    seen.set(nonce, now + life * 2);
    return { value, nonce };
  }
  async function handle(req: IncomingMessage, res: ServerResponse) {
    const finish = (code: number, data?: Buffer) => {
      if (res.destroyed || res.writableEnded) return;
      res.writeHead(code, {
        "Cache-Control": "no-store",
        "Content-Type": "application/octet-stream",
        "X-Content-Type-Options": "nosniff",
        Connection: "close",
      });
      res.end(data);
    };
    // The production main window strips its own desktop Origin and Sec-Fetch-*
    // headers. Every POST still needs an authenticated, fresh AES-GCM envelope.
    const native =
      req.headers.origin === undefined &&
      !Object.keys(req.headers).some((k) => k.startsWith("sec-fetch-"));
    if (
      req.socket.remoteAddress !== address ||
      req.headers.host !== address + ":" + req.socket.localPort ||
      (!native && req.headers.origin !== origin) ||
      req.url !== "/v1/brief"
    )
      return finish(403);
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    if (req.method === "OPTIONS") {
      if (req.headers["access-control-request-method"] !== "POST") return finish(405);
      res.setHeader("Access-Control-Allow-Methods", "POST");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type");
      res.setHeader("Access-Control-Allow-Private-Network", "true");
      return finish(204);
    }
    if (req.method !== "POST" || req.headers["content-type"] !== "application/octet-stream")
      return finish(405);
    const bytes = Number(req.headers["content-length"]);
    if (!Number.isSafeInteger(bytes) || bytes < 29 || bytes > maxBytes) return finish(413);
    const collected: Buffer[] = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > bytes) return finish(413);
      collected.push(chunk);
    }
    let request;
    try {
      request = decode(Buffer.concat(collected));
    } catch {
      return finish(403);
    }
    const { nonce, value } = request;
    const send = (body: unknown) => finish(200, responseEnvelope(body, nonce));
    if (value.kind === "check") return send({ model: MODEL, ready: true });
    if (busy) return send({ error: "busy" });
    if (value.kind !== "summarize") return send({ error: "bad_request" });
    if (res.destroyed) return;
    const controller = new AbortController();
    res.once("close", () => {
      if (!res.writableEnded) controller.abort();
    });
    busy = true;
    try {
      const records = validateRecords(value.records);
      const output = await summarize(records, controller.signal);
      send(output);
    } catch (error) {
      send({ error: error instanceof SummaryError ? error.message : "runtime" });
    } finally {
      busy = false;
    }
  }
  const server = createServer(
    { maxHeaderSize: 4096, headersTimeout: 8000, requestTimeout: 25000, keepAliveTimeout: 1000 },
    (req, res) => {
      void handle(req, res).catch(() => res.destroy());
    },
  );
  server.maxConnections = 8;
  server.on("clientError", (_err, socket) => socket.destroy());
  return server;
}
