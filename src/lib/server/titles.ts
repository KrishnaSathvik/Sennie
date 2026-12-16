import "server-only";
import { db, must } from "@/lib/server/db";
import { titleOf } from "@/lib/titles";

/** The beginning is enough to name it, and a live call often begins with half a sentence. */
const LOOKED_AT = 6;

/** What these conversations are called, in the list of them and in Patterns. */
export async function readTitles(userId: string, conversations: string[]): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  const ids = [...new Set(conversations)];
  for (let at = 0; at < ids.length; at += 100) {
    const rows = must(
      await db()
        .from("conversations")
        .select("id, turns(request_text, transcript, activities(title), media_assets!media_assets_turn_id_fkey(id))")
        .eq("user_id", userId)
        .in("id", ids.slice(at, at + 100))
        .order("created_at", { referencedTable: "turns" })
        .limit(LOOKED_AT, { referencedTable: "turns" }),
    );
    for (const row of rows)
      found.set(row.id, titleOf(row.turns.map((turn) => ({ request: turn.request_text, transcript: turn.transcript, titles: turn.activities.map((item) => item.title), media: turn.media_assets.length > 0 }))));
  }
  return found;
}
