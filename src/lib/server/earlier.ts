import "server-only";
import { nameOf, type ActivityKind } from "@/lib/activities";
import { db, must } from "@/lib/server/db";
import type { MediaKind } from "@/lib/types";

/** Something they shared before whose sound or picture can still be fetched. `line` says which it is, in words. */
export type Earlier = { id: string; turnId: string; kind: MediaKind; type: string; seconds: number; bytes: number; checked: boolean; path: string; line: string };

const HERE = 8;
const ELSEWHERE = 4;
/** More than are shown, because some of them may not be brought up. */
const LOOKED_THROUGH = 30;
const FIELDS =
  "id, kind, type, seconds, bytes, checked, path, turn_id, turns!media_assets_turn_id_fkey!inner(conversation_id, created_at, crisis, sensitive, let_be, activities(media_id, excluded, corrected, kind, label, title, practice_targets(name)))";

type Row = Omit<Earlier, "turnId" | "line"> & {
  turn_id: string;
  turns: {
    conversation_id: string;
    created_at: string;
    let_be: boolean;
    activities: { media_id: string | null; excluded: boolean; corrected: boolean; kind: ActivityKind; label: string | null; title: string; practice_targets: { name: string } | null }[];
  };
};

/** Only what is theirs, still there and saved with a message. Never from a talk about danger or something painful. */
const theirs = (userId: string) =>
  db().from("media_assets").select(FIELDS).eq("user_id", userId).eq("status", "ready").eq("turns.crisis", false).eq("turns.sensitive", false);

/** What they left out of their patterns is not brought back either. */
const allowed = (row: Row) => !row.turns.activities.some((item) => item.excluded && (item.media_id === row.id || item.media_id === null));

function toEarlier({ turn_id, turns, ...media }: Row, conversationId: string, zone: string): Earlier {
  const about = turns.activities.find((item) => item.media_id === media.id);
  // A title from before they corrected what it was would name it wrongly.
  const name = about && [(!about.corrected && about.title) || nameOf(about), about.practice_targets?.name].filter(Boolean).join(", ");
  const at = new Intl.DateTimeFormat("sv-SE", { timeZone: zone, dateStyle: "short", timeStyle: "short" }).format(new Date(turns.created_at));
  const line = [media.kind, media.seconds > 0 && `${media.seconds.toFixed(1)} seconds`, at, turns.conversation_id === conversationId ? "in this talk" : "in another talk", name && `"${name}"`].filter(Boolean).join(", ");
  return { ...media, turnId: turn_id, line };
}

/** What Sennie may ask to hear or see again, oldest first. With memory off that is only what belongs to this talk. */
export async function sharedBefore(userId: string, conversationId: string, zone: string, memoryOn: boolean): Promise<Earlier[]> {
  const newest = { ascending: false };
  const [here, elsewhere] = await Promise.all([
    theirs(userId).eq("turns.conversation_id", conversationId).order("created_at", newest).limit(LOOKED_THROUGH),
    memoryOn ? theirs(userId).neq("turns.conversation_id", conversationId).eq("turns.let_be", false).order("created_at", newest).limit(LOOKED_THROUGH) : { data: [], error: null },
  ]);
  const pick = (result: { data: unknown; error: { message: string } | null }, most: number) => (must(result) as Row[]).filter(allowed).slice(0, most);
  return [...pick(here, HERE), ...pick(elsewhere, ELSEWHERE)]
    .sort((a, b) => a.turns.created_at.localeCompare(b.turns.created_at))
    .map((row) => toEarlier(row, conversationId, zone));
}

/** One of them by itself, or null when it is gone or may not be brought up. From another talk, not when they deleted its note. */
export async function earlierOne(userId: string, mediaId: string, conversationId: string, zone: string): Promise<Earlier | null> {
  const row = (must(await theirs(userId).eq("id", mediaId)) as unknown as Row[]).find((item) => allowed(item) && (item.turns.conversation_id === conversationId || !item.turns.let_be));
  return row ? toEarlier(row, conversationId, zone) : null;
}
