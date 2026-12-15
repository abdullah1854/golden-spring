import { accessSync, constants } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { readPairing } from "./installation.ts";
import { createSummaryServer } from "./server.ts";

if (process.argv.length !== 2) throw new Error("Usage: node frontend/summary/start.ts");
let key: Buffer;
try {
  key = readPairing();
} catch {
  throw new Error("Missing or invalid private pairing. Check the --summaries build instructions.");
}
try {
  accessSync(join(homedir(), ".local/bin/agy"), constants.X_OK);
} catch {
  throw new Error("Install the official Antigravity CLI at ~/.local/bin/agy and sign in first.");
}
const server = createSummaryServer(key);
server.once("error", () => {
  console.error("Could not start the local summary helper. Check whether another copy is running.");
  process.exitCode = 1;
});
server.listen(48391, "127.0.0.1", () => {
  console.log(
    "Golden Spring summary helper is ready. Leave this terminal open. Press Ctrl+C to stop.",
  );
});
function stop() {
  server.close();
  server.closeAllConnections();
}
process.once("SIGINT", stop);
process.once("SIGTERM", stop);
