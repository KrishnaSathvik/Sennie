import "server-only";
import { reflect, type Spent } from "@/lib/server/astra";
import { db, must } from "@/lib/server/db";
import { limits } from "@/lib/server/limits";
import { insightsOn } from "@/lib/server/patterns";
import { fingerprint, reflectionInput } from "@/lib/patterns";
import type { PatternsView } from "@/lib/types";

const ENOUGH_TALKS = 5;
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
  const claim = must(await db().rpc("claim_turn", { p_turn: id, p_user: userId, p_network: network, p_reserve: 30_000, p_limits: limits() }));
  if (claim !== "go") return;
  let spent: Spent | null = null;
  try {
    const { turnIds, ...facts } = reflectionInput(view);
    const reflection = await reflect(facts, (item) => (spent = item));
    const row = { user_id: userId, period: view.period, starts: view.starts, fingerprint: fingerprint(view), reflection, turn_ids: turnIds, created_at: new Date().toISOString() };
    must(await db().from("insight_snapshots").upsert(row).select("starts"));
  } finally {
    const cost = (spent as Spent | null)?.microUsd ?? 0;
    const { error: ending } = await db().rpc("end_turn", { p_turn: id, p_saved: false, p_spent: cost });
    if (ending) console.error("end reflection", ending.message);
  }
}
