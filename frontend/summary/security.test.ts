import { request as httpRequest } from "node:http";
import test from "node:test";
import { strict as assert } from "node:assert";
import { createSummaryServer } from "./server.ts";
import { randomBytes, createCipheriv, createDecipheriv } from "node:crypto";
import { once } from "node:events";
import { summarize, splitRecords, parseBrief, validateRecords } from "./summarize.ts";
const key = randomBytes(32);
const origin = "t3code://app";
let url: string;
const prefix = "golden-spring-summary-v1:";
function build(data: object, k = key) {
  const iv = randomBytes(12),
    cipher = createCipheriv("aes-256-gcm", k, iv);
  cipher.setAAD(Buffer.from(prefix + "request"));
  return Buffer.concat([
    iv,
    cipher.update(JSON.stringify({ at: Date.now(), kind: "check", ...data })),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
}
const send = (body: Buffer, src = origin) =>
  fetch(url, {
    method: "POST",
    headers: { "content-type": "application/octet-stream", origin: src },
    body: Uint8Array.from(body),
  });
test("loopback only accepts paired fresh requests from the app and cannot replay a request", async (t) => {
  const server = createSummaryServer(key);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  const bound = server.address();
  assert(bound && typeof bound === "object");
  url = "http://127.0.0.1:" + bound.port + "/v1/brief";
  const desktop = (packet: Buffer, extra: Record<string, string> = {}) =>
    new Promise<number | undefined>((resolve, reject) => {
      const req = httpRequest(
        url,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/octet-stream",
            "Content-Length": packet.length,
            ...extra,
          },
        },
        (res) => {
          res.resume();
          res.once("end", () => resolve(res.statusCode));
        },
      );
      req.on("error", reject);
      req.end(packet);
    });
  const nativePacket = build({});
  assert.equal(await desktop(nativePacket), 200);
  assert.equal(await desktop(nativePacket), 403);
  assert.equal(await desktop(build({}, randomBytes(32))), 403);
  assert.equal(await desktop(build({}), { "Sec-Fetch-Site": "cross-site" }), 403);
  assert.equal(await desktop(build({}), { Origin: "null" }), 403);
  const packet = build({});
  assert.equal((await send(packet, "https://example.org")).status, 403);
  assert.equal((await send(packet, "null")).status, 403);
  assert.equal((await send(build({}, randomBytes(32)))).status, 403);
  assert.equal((await send(build({ at: Date.now() - 180000 }))).status, 403);
  const altered = Buffer.from(packet);
  altered[15] ^= 1;
  assert.equal((await send(altered)).status, 403);
  const response = await send(packet);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("access-control-allow-origin"), origin);
  const bytes = Buffer.from(await response.arrayBuffer());
  assert(!bytes.includes("gemini"));
  const c = createDecipheriv("aes-256-gcm", key, bytes.subarray(0, 12));
  c.setAAD(Buffer.from(prefix + "result:" + packet.subarray(0, 12).toString("hex")));
  c.setAuthTag(bytes.subarray(-16));
  assert.deepEqual(
    JSON.parse(Buffer.concat([c.update(bytes.subarray(12, -16)), c.final()]).toString()),
    { ready: true, model: "gemini-4-neon" },
  );
  assert.equal((await send(packet)).status, 403);
});
test("long transcripts cover every section in order, then reconcile", async () => {
  const rows = validateRecords(
    Array.from({ length: 54 }, (_, i) => ({
      role: "user",
      text: "note " + i + " " + ("出発🍊 " + i).repeat(90),
    })),
  );
  const pieces = splitRecords(rows, 900);
  const out = pieces
    .flatMap((p) => p.split("\n").map((x) => JSON.parse(x)))
    .map((x) => x.text)
    .join("");
  assert.equal(out, rows.map((x) => x.text).join(""));
  let n = 0;
  const response = await summarize(
    rows,
    new AbortController().signal,
    async (input) => {
      n++;
      if (input.includes("ordered summaries")) {
        assert(input.includes("section 1"));
        assert(input.includes("section 3"));
      }
      return JSON.stringify({
        status: "active",
        overview: "section " + n,
        points: [],
        open: [],
        next: null,
      });
    },
    4100,
  );
  assert(response.sections > 3);
  assert(n > response.sections);
});
test("invalid model output, oversized input and abort never return a partial brief", async () => {
  assert.throws(() => parseBrief('{"points":[]}'), /invalid/);
  assert.throws(() => validateRecords([{ role: "other", text: "a".repeat(3_500_001) }]), /large/);
  const rows = validateRecords([{ role: "user", text: "Example" }]);
  await assert.rejects(
    summarize(rows, AbortSignal.abort(), async () => ""),
    /cancelled/,
  );
  await assert.rejects(
    summarize(rows, new AbortController().signal, async () => "bad"),
    /invalid/,
  );
});
