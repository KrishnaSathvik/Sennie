import { setTimeout as wait } from "node:timers/promises";
import { step } from "./queue.ts";
import { serve } from "./server.ts";

const IDLE_MS = 2000;
/** How long a job may go on after being told to stop. One cut off comes back by itself. */
const GRACE_MS = 25_000;

const secret = process.env.WORKER_SECRET;
if (!secret) throw new Error("WORKER_SECRET is not set");
const port = Number(process.env.WORKER_PORT ?? 4020);
const host = process.env.WORKER_HOST ?? "127.0.0.1";

const stopping = new AbortController();
const server = await serve(secret, port, host);
console.log(`worker on ${host}:${port}`);

for (const signal of ["SIGTERM", "SIGINT"] as const)
  process.on(signal, () => {
    if (stopping.signal.aborted) process.exit(1);
    stopping.abort();
    server.close();
    setTimeout(() => process.exit(0), GRACE_MS).unref();
  });

while (!stopping.signal.aborted) {
  const busy = await step().catch((error) => {
    console.error("queue", error instanceof Error ? error.message : "unknown error");
    return false;
  });
  if (!busy) await wait(IDLE_MS, undefined, { signal: stopping.signal }).catch(() => {});
}
