import { db, must } from "@/lib/server/db";
import { isCron, workQueue } from "@/lib/server/worker";

export const maxDuration = 300;

/** Every five minutes: measures whatever still waits, such as a second try or a recording whose worker stopped. When nothing does, it only asks the database and leaves the worker asleep. */
export async function GET(request: Request): Promise<Response> {
  if (!isCron(request)) return Response.json({ error: "signed-out" }, { status: 401 });
  const recovered = must(await db().rpc("recover_runs")) as number;
  if (recovered > 0) console.error("queue", `${recovered} recordings had no job left`);
  return Response.json({ recovered, jobs: await workQueue() });
}
