const PREFIX = "golden-spring-summary-v1";
const endpoint = "http://127.0.0.1:48391/v1/brief";
const utf8 = new TextEncoder();

// The desktop profile survives replacement of the custom frontend. Store the non-exportable
// Web Crypto key itself, never the pairing bytes or a printable copy in localStorage.
const pairingDatabase = "golden-spring:optional-summary";
async function profilePairing(save?: CryptoKey): Promise<CryptoKey | null> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(pairingDatabase, 1);
    request.onupgradeneeded = () => request.result.createObjectStore("pairing");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => {
      request.onsuccess = () => request.result.close();
      reject(new Error("storage"));
    };
  });
  try {
    return await new Promise<CryptoKey | null>((resolve, reject) => {
      const tx = db.transaction("pairing", save ? "readwrite" : "readonly");
      const store = tx.objectStore("pairing");
      const request = save ? store.put(save, "local") : store.get("local");
      tx.onabort = () => reject(tx.error);
      tx.oncomplete = () => {
        const key: unknown = request.result;
        resolve(
          key instanceof CryptoKey &&
            key.type === "secret" &&
            !key.extractable &&
            key.algorithm.name === "AES-GCM" &&
            "length" in key.algorithm &&
            key.algorithm.length === 256 &&
            key.usages.includes("encrypt") &&
            key.usages.includes("decrypt")
            ? key
            : null,
        );
      };
    });
  } finally {
    db.close();
  }
}

async function privatePairingFile() {
  const response = await fetch("/.well-known/spring-summary.bin", {
    cache: "no-store",
    credentials: "omit",
    redirect: "error",
  }).catch(() => null);
  const bytes = response?.ok ? await response.arrayBuffer().catch(() => null) : null;
  if (bytes?.byteLength !== 32) return null;
  return crypto.subtle.importKey("raw", bytes, "AES-GCM", false, ["encrypt", "decrypt"]);
}

let pending: Promise<CryptoKey> | null = null;
let recheckFile = false;
async function readPairing() {
  if (location.protocol !== "t3code:" || location.host !== "app") throw new Error("desktop");
  const saved = await profilePairing().catch(() => null);
  if (saved && !recheckFile) return saved;
  const key = await privatePairingFile();
  if (!key) {
    // A rejected request can also mean clock skew. Keep a verified profile usable
    // after the clock is corrected, even when this build has no bootstrap file.
    if (saved) return saved;
    throw new Error("pairing");
  }
  // Authenticate a new file before saving it. The local challenge contains no thread
  // text and the helper does not start a model for this request.
  const result = await exchangeWithKey(key, { kind: "check" }, AbortSignal.timeout(8000));
  if (!result || typeof result !== "object" || !("ready" in result) || result.ready !== true)
    throw new Error("rejected");
  await profilePairing(key).catch(() => null);
  recheckFile = false;
  return key;
}

function pairedKey() {
  return (pending ??= readPairing().catch((error: unknown) => {
    pending = null;
    throw error;
  }));
}

// Bootstrap once, even if the next build arrives before the first Generate click.
let initialized = false;
export function prepareBriefPairing() {
  if (initialized) return;
  initialized = true;
  void pairedKey().catch(() => {
    // Surface failures only when a summary is requested or restored.
  });
}

function hex(bytes: Uint8Array) {
  return Array.from(bytes, (x) => x.toString(16).padStart(2, "0")).join("");
}
export async function exchangeBrief(payload: object, signal: AbortSignal): Promise<unknown> {
  const key = await pairedKey();
  signal.throwIfAborted();
  try {
    return await exchangeWithKey(key, payload, signal);
  } catch (error) {
    if (error instanceof Error && error.message === "rejected") {
      // A subsequent user retry may pick up a corrected installation. Never replay a generation.
      pending = null;
      recheckFile = true;
    }
    throw error;
  }
}

async function exchangeWithKey(
  key: CryptoKey,
  payload: object,
  signal: AbortSignal,
): Promise<unknown> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plaintext = utf8.encode(JSON.stringify({ ...payload, at: Date.now() }));
  if (plaintext.length > 8 * 1024 * 1024 - 28) throw new Error("large");
  const encrypted = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: utf8.encode(PREFIX + ":request") },
    key,
    plaintext,
  );
  const body = new Uint8Array(iv.byteLength + encrypted.byteLength);
  body.set(iv);
  body.set(new Uint8Array(encrypted), iv.byteLength);
  const failed = () => {
    throw new Error(
      signal.aborted && signal.reason?.name !== "TimeoutError" ? "cancelled" : "offline",
    );
  };
  const response = await fetch(endpoint, {
    method: "POST",
    body,
    signal,
    cache: "no-store",
    credentials: "omit",
    redirect: "error",
    referrerPolicy: "no-referrer",
    headers: { "Content-Type": "application/octet-stream" },
  }).catch(failed);
  if (response.status === 403) throw new Error("rejected");
  if (!response.ok) throw new Error(response.status === 413 ? "large" : "offline");
  const bytes = new Uint8Array(await response.arrayBuffer().catch(failed));
  if (bytes.length < 28 || bytes.length > 100000) throw new Error("invalid");
  const reply = await crypto.subtle.decrypt(
    {
      name: "AES-GCM",
      iv: bytes.slice(0, 12),
      additionalData: utf8.encode(PREFIX + ":result:" + hex(iv)),
    },
    key,
    bytes.slice(12),
  );
  return JSON.parse(new TextDecoder().decode(reply)) as unknown;
}

// Bind the saved brief to its environment and thread, even if two machines have the same ID.
export async function encodeSavedBrief(scope: string, brief: unknown): Promise<string> {
  const key = await pairedKey();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: utf8.encode(PREFIX + ":cache:" + scope) },
    key,
    utf8.encode(JSON.stringify(brief)),
  );
  return btoa(String.fromCharCode(...iv, ...new Uint8Array(cipher)));
}
export async function decodeSavedBrief(scope: string, data: string): Promise<unknown> {
  if (data.length > 90000) throw new Error("invalid");
  const bytes = Uint8Array.from(atob(data), (char) => char.charCodeAt(0));
  // A first launch during a helper outage can still open an existing authenticated
  // summary locally. Never persist this fallback key or use it to send a request.
  const key = await pairedKey().catch(async (error: unknown) => {
    if (error instanceof Error && error.message === "offline") {
      const local = await privatePairingFile();
      if (local) return local;
    }
    throw error;
  });
  const saved = await crypto.subtle.decrypt(
    {
      name: "AES-GCM",
      iv: bytes.slice(0, 12),
      additionalData: utf8.encode(PREFIX + ":cache:" + scope),
    },
    key,
    bytes.slice(12),
  );
  return JSON.parse(new TextDecoder().decode(saved)) as unknown;
}
