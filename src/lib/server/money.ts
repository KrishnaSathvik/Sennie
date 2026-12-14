import "server-only";
import { Purse } from "@/lib/budget";
import { db, must } from "@/lib/server/db";
import { limits } from "@/lib/server/limits";

export type Claim = "go" | "wait" | "busy" | "limit" | "cancelled";
type Who = { id: string; userId: string; network: string; work: "talk" | "make" | "look-back"; hold: number };

/** What paid work goes by: its money, and when it has to be done. */
export type Means = { purse: Purse; until: AbortSignal };

/** Asks the database whether this may start, and holds back the money. With "go" comes the purse every call is paid from. */
export async function claim({ id, userId, network, work, hold }: Who): Promise<{ answer: "go"; purse: Purse } | { answer: Exclude<Claim, "go"> }> {
  const answer = must(await db().rpc("claim_turn", { p_turn: id, p_user: userId, p_network: network, p_reserve: hold, p_limits: limits(), p_work: work })) as unknown as Claim;
  if (answer !== "go") return { answer };
  const more = async (total: number) => (await db().rpc("hold_more", { p_turn: id, p_total: total, p_limits: limits() })).data === true;
  return { answer, purse: new Purse(hold, more) };
}

/** Gives back what was not used. `counted`: it was a turn that worked, so it also counts towards the number of turns. */
export async function settle(id: string, purse: Purse, counted: boolean): Promise<void> {
  const { error } = await db().rpc("end_turn", { p_turn: id, p_saved: counted, p_spent: Math.ceil(purse.total()) });
  if (error) console.error("end turn", error.message); // What it held stays counted.
}

/** Writes down what was paid. `turnId` only when that turn is kept. */
export async function writeDown(userId: string, turnId: string | null, purse: Purse): Promise<void> {
  if (purse.spent.length === 0) return;
  const rows = purse.spent.map((item) => ({ user_id: userId, turn_id: turnId, service: item.service, input_units: item.input, output_units: item.output, micro_usd: Math.ceil(item.microUsd) }));
  const { error } = await db().from("usage_ledger").insert(rows);
  if (error) console.error("ledger", error.message);
}

export const within = (until: AbortSignal, ms: number) => AbortSignal.any([until, AbortSignal.timeout(ms)]);
