import { readTitles } from "@/lib/server/titles";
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
    .select("id, created_at")
    .eq("user_id", user.id)
    .order("created_at", { ascending: false })
    .limit(PAGE);
  if (ids) query = query.in("id", ids.slice(0, 100));
  if (before && !Number.isNaN(Date.parse(before))) query = query.lt("created_at", before);
  const rows = must(await query);
  const titles = await readTitles(user.id, rows.map((row) => row.id));
  return Response.json(rows.map((row): ConversationSummary => ({ id: row.id, createdAt: row.created_at, title: titles.get(row.id) ?? "Conversation" })));
});
