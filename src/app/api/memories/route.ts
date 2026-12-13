import { db, must, withUser } from "@/lib/server/db";
import { MEMORY_FIELDS, toMemory } from "@/lib/server/memories";

export const GET = withUser(async (_request, user) => {
  const rows = must(await db().from("memories").select(MEMORY_FIELDS).eq("user_id", user.id).order("created_at", { ascending: false }).limit(500));
  return Response.json(rows.map(toMemory));
});
