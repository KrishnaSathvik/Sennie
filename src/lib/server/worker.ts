import "server-only";
import { timingSafeEqual } from "node:crypto";
import { after } from "next/server";
import { db, must } from "@/lib/server/db";

/** The worker may be asleep, and then it has to start first. */
export const WAKING = 60_000;
/** Five minutes of piano take more than half a minute on a fast computer, and can take twice that elsewhere. */
export const MEASURING = 120_000;
const TRIES = 3;

/** Asks the worker for something. Asking twice does no harm, so what got lost while it was starting is asked again. */
export async function askWorker(path: string, body: object, signal: AbortSignal): Promise<Response> {
  const url = process.env.WORKER_URL?.replace(/\/+$/, "");
  if (!url) throw new Error("WORKER_URL is not set");
  for (let tries = 1; ; tries++) {
    const response = await fetch(`${url}${path}`, {
      method: "POST",
      headers: { authorization: `Bearer ${process.env.WORKER_SECRET}`, "content-type": "application/json" },
      body: JSON.stringify(body),
      signal,
    }).catch((error) => {
      if (signal.aborted || tries === TRIES) throw error;
      return null;
    });
    // These come from in front of the worker, not from the worker itself.
    if (response && (tries === TRIES || ![502, 503, 504].includes(response.status))) return response;
    await new Promise((resolve) => setTimeout(resolve, tries * 1000));
    signal.throwIfAborted();
  }
}

/** Gets the worker to do what waits in the queue, and says how many jobs that was. It is left asleep when there is nothing. Never throws: what is not done now is found within five minutes. */
export async function workQueue(): Promise<number> {
  try {
    if (!must(await db().rpc("jobs_ready"))) return 0;
    const response = await askWorker("/work", {}, AbortSignal.timeout(280_000));
    if (!response.ok) throw new Error(`worker ${response.status}`);
    return ((await response.json()) as { jobs: number }).jobs;
  } catch (error) {
    console.error("queue", String(error));
    return 0;
  }
}

/** Starts the worker while a recording is still on its way up, so that nobody waits for it afterwards. */
export const wakeWorker = () =>
  after(() => fetch(`${process.env.WORKER_URL?.replace(/\/+$/, "")}/health`, { signal: AbortSignal.timeout(WAKING) }).then((response) => response.text()).catch(() => {}));

/** Vercel Cron proves itself with CRON_SECRET. */
export function isCron(request: Request): boolean {
  const want = Buffer.from(`Bearer ${process.env.CRON_SECRET ?? ""}`);
  const got = Buffer.from(request.headers.get("authorization") ?? "");
  return !!process.env.CRON_SECRET && want.length === got.length && timingSafeEqual(want, got);
}
