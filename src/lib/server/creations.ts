import "server-only";
import { createHash } from "node:crypto";
import { z } from "zod";
import { blockSchema, describe, stateSchema, type Block, type Creation, type State } from "@/lib/blocks";
import { barsIn } from "@/lib/score";
import { db, must } from "@/lib/server/db";

export const CREATION_FIELDS = "id, turn_id, position, root, version, block, state, path, used_at, finished_at, created_at, creation_tries(turn_id, right_notes, timing_ms, created_at)";

export type CreationRow = {
  id: string;
  turn_id: string;
  position: number;
  root: string;
  version: number;
  block: Block;
  state: State;
  path: string | null;
  used_at: string | null;
  finished_at: string | null;
  created_at: string;
  creation_tries: { turn_id: string | null; right_notes: number; timing_ms: number | null; created_at: string }[];
};

export const toCreation = (row: CreationRow): Creation => ({
  id: row.id,
  turnId: row.turn_id,
  block: row.block,
  state: row.state,
  root: row.root,
  version: row.version,
  file: row.path !== null,
  used: row.used_at !== null,
  finished: row.finished_at !== null,
  tries: [...row.creation_tries]
    .sort((a, b) => a.created_at.localeCompare(b.created_at))
    .map((item) => ({ at: item.created_at, turnId: item.turn_id, right: item.right_notes, timingMs: item.timing_ms })),
});

/** Making something for a turn always has the same claim, so two taps never pay twice. */
export const claimFor = (turnId: string) => createHash("sha256").update(`make ${turnId}`).digest("hex").replace(/^(.{8})(.{4}).(.{3}).(.{3})(.{12}).*$/, "$1-$2-4$3-8$4-$5");

const MOST = 6;

/** What is on their screen in this talk, then a few things from earlier talks. Only the newest version of each. */
export async function onScreen(userId: string, conversationId: string, memoryOn: boolean, /** Only from messages up to then. */ upTo?: string): Promise<Creation[]> {
  const ask = () => {
    const query = db().from("creations").select(`${CREATION_FIELDS}, turns!inner(conversation_id, created_at, activities(excluded))`).eq("user_id", userId).order("created_at", { ascending: false });
    return upTo ? query.lte("turns.created_at", upTo) : query;
  };
  const [here, before] = await Promise.all([
    ask().eq("turns.conversation_id", conversationId).limit(20),
    memoryOn ? ask().neq("turns.conversation_id", conversationId).eq("turns.sensitive", false).eq("turns.let_be", false).limit(12) : { data: [], error: null },
  ]);
  const newest = new Map<string, Creation>();
  const tries = new Map<string, Creation["tries"]>();
  type Row = CreationRow & { turns: { activities: { excluded: boolean }[] } };
  // From an earlier talk only when they left nothing of that talk out.
  const earlier = (must(before) as unknown as Row[]).filter((row) => !row.turns.activities.some((item) => item.excluded));
  for (const row of [...(must(here) as unknown as Row[]), ...earlier]) {
    const item = toCreation(row);
    tries.set(item.root, [...item.tries, ...(tries.get(item.root) ?? [])]);
    const known = newest.get(item.root);
    if (!known || known.version < item.version) newest.set(item.root, item);
  }
  // Tries at an older version still say how practice is going.
  return [...newest.values()].slice(0, MOST).map((item) => ({ ...item, tries: tries.get(item.root)! }));
}

/** Numbered from 1, as Astra refers to them. */
export const listed = (made: Creation[], turnsHere: Set<string> | null): string[] =>
  made.map((item, index) => `${index + 1}. ${describe(item)}${turnsHere && !turnsHere.has(item.turnId) ? " (from an earlier talk)" : ""}`);

/** What a private talk sends back about its own screen. Read as strictly as anything else from outside. */
export const shownSchema = z
  .array(
    z.object({
      id: z.uuid(), turnId: z.uuid(), block: blockSchema, state: stateSchema, root: z.uuid(), version: z.number().int().min(1).max(99),
      file: z.boolean(), used: z.boolean(), finished: z.boolean(),
      tries: z.array(z.object({ at: z.string().max(40), turnId: z.uuid().nullable(), right: z.number().min(0).max(100), timingMs: z.number().nullable() })).max(50),
    }),
  )
  .max(MOST);

export type Adjust = { item: number; tempo: number | null; parts: string[] | null; bars: number[] | null; serves: number | null; again: boolean };

/** The new settings, or null when that makes no sense for this thing. */
export function adjustedState({ block, state }: Creation, change: Adjust): State | null {
  const next: State = change.again ? (({ answers: _a, known: _k, done: _d, ...rest }) => rest)(state) : { ...state };
  if (block.type === "music") {
    if (change.tempo !== null) next.tempo = Math.round(Math.min(300, Math.max(20, change.tempo)));
    if (change.parts) {
      const wanted = change.parts.map((name) => name.toLowerCase().trim());
      const off = block.tracks.flatMap((track, index) => (wanted.includes(track.name.toLowerCase()) ? [] : [index]));
      if (off.length < block.tracks.length) next.muted = off;
    }
    if (change.bars) {
      const last = barsIn(block) - 1;
      const [from, to = from] = change.bars.map((bar) => Math.min(last, Math.max(0, Math.round(bar) - 1)));
      next.loop = Number.isFinite(from) && to >= from && !(from === 0 && to === last) ? [from, to] : null;
    }
  }
  if (block.type === "recipe" && change.serves !== null) next.serves = Math.min(100, Math.max(1, Math.round(change.serves)));
  const parsed = stateSchema.safeParse(next);
  return parsed.success && JSON.stringify(parsed.data) !== JSON.stringify(state) ? parsed.data : null;
}
