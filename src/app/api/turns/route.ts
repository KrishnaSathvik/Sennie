import { db, isUuid, must, withUser } from "@/lib/server/db";
import type { Turn } from "@/lib/types";

/** The talks in one conversation, or on one day. */
export const GET = withUser(async (request, user) => {
  const params = new URL(request.url).searchParams;
  const conversation = params.get("conversation");
  const day = params.get("day");
  let query = db()
    .from("turns")
    .select("id, conversation_id, created_at, transcript, reply, crisis")
    .eq("user_id", user.id)
    .order("created_at")
    .limit(200);
  if (isUuid(conversation)) query = query.eq("conversation_id", conversation);
  else if (day && /^\d{4}-\d{2}-\d{2}$/.test(day)) query = query.eq("local_day", day);
  else return Response.json({ error: "bad-request" }, { status: 400 });
  const turns: Turn[] = must(await query).map((row) => ({
    id: row.id,
    conversationId: row.conversation_id,
    createdAt: row.created_at,
    transcript: row.transcript,
    reply: row.reply,
    crisis: row.crisis,
  }));
  return Response.json(turns);
});
