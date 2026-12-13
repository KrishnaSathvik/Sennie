import { db, must, withUser } from "@/lib/server/db";
import type { ConversationSummary } from "@/lib/types";

export const GET = withUser(async (_request, user) => {
  const rows = must(
    await db()
      .from("conversations")
      .select("id, created_at, turns(transcript)")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false })
      .order("created_at", { referencedTable: "turns" })
      .limit(1, { referencedTable: "turns" })
      .limit(100),
  );
  const list: ConversationSummary[] = rows.map((row) => ({
    id: row.id,
    createdAt: row.created_at,
    title: row.turns[0]?.transcript ?? "",
  }));
  return Response.json(list);
});
