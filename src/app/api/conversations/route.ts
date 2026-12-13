import { db, must, withUser } from "@/lib/server/db";
import type { ConversationSummary } from "@/lib/types";

const PAGE = 50;

/** Earlier talks, newest first. q searches what was typed, said and answered. */
export const GET = withUser(async (request, user) => {
  const params = new URL(request.url).searchParams;
  const before = params.get("before");
  const words = (params.get("q") ?? "").match(/[\p{L}\p{N}]+/gu)?.slice(0, 10) ?? [];

  let ids: string[] | null = null;
  if (words.length > 0) {
    const rows = must(
      await db()
        .from("turns")
        .select("conversation_id")
        .eq("user_id", user.id)
        .textSearch("search", words.map((word) => `${word}:*`).join(" & "), { config: "simple" })
        .order("created_at", { ascending: false })
        .limit(200),
    );
    ids = [...new Set(rows.map((row) => row.conversation_id as string))];
    if (ids.length === 0) return Response.json([]);
  }
  let query = db()
    .from("conversations")
    .select("id, created_at, turns(request_text, transcript, activities(title))")
    .eq("user_id", user.id)
    .order("created_at", { ascending: false })
    .order("created_at", { referencedTable: "turns" })
    .limit(1, { referencedTable: "turns" })
    .limit(PAGE);
  if (ids) query = query.in("id", ids.slice(0, 100));
  if (before && !Number.isNaN(Date.parse(before))) query = query.lt("created_at", before);
  const list: ConversationSummary[] = must(await query).map((row) => {
    const first = row.turns[0];
    return { id: row.id, createdAt: row.created_at, title: (first?.activities[0]?.title || first?.request_text || first?.transcript || "A talk").slice(0, 120) };
  });
  return Response.json(list);
});
