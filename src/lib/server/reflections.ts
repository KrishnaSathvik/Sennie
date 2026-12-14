import "server-only";
import { reflect } from "@/lib/server/astra";
import { db, must } from "@/lib/server/db";
import { claim, settle, writeDown } from "@/lib/server/money";
import { insightsOn } from "@/lib/server/patterns";
import { fingerprint, reflectionInput } from "@/lib/patterns";
import type { PatternsView } from "@/lib/types";

const ENOUGH_TALKS = 5;
/** A first guess. The real most is held back just before asking. */
const HOLD = 80_000;
const REST = 6 * 60 * 60 * 1000;

/**
 * Writes a reflection when the history behind the last one has changed, at most every six hours.
 * Runs after the page is sent, so nobody waits. It shows the next time the page loads.
 */
export async function refreshReflection(userId: string, network: string, view: PatternsView): Promise<void> {
  if (view.period === "year" || view.sample || view.reflection || view.overview.conversations < ENOUGH_TALKS) return;
  if (!(await insightsOn(userId))) return;
  const { data: last, error } = await db()
    .from("insight_snapshots")
    .select("created_at")
    .match({ user_id: userId, period: view.period, starts: view.starts })
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (last && Date.now() - Date.parse(last.created_at) < REST) return;

  // Counted against the same daily money limits as a turn, but not as a turn.
  const id = crypto.randomUUID();
  const started = await claim({ id, userId, network, work: "look-back", hold: HOLD });
  if (started.answer !== "go") return;
  const { purse } = started;
  try {
    const { turnIds, ...facts } = reflectionInput(view);
    const reflection = await reflect(facts, { purse, until: AbortSignal.timeout(50_000) });
    const row = { user_id: userId, period: view.period, starts: view.starts, fingerprint: fingerprint(view), reflection, turn_ids: turnIds, created_at: new Date().toISOString() };
    must(await db().from("insight_snapshots").upsert(row).select("starts"));
  } finally {
    await settle(id, purse, false);
    await writeDown(userId, null, purse);
  }
}
