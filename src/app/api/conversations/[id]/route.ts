import { db, isUuid, must, withUser } from "@/lib/server/db";
import { deleteTurns } from "@/lib/server/turns";

export const DELETE = withUser<{ params: Promise<{ id: string }> }>(async (_request, user, { params }) => {
  const { id } = await params;
  if (!isUuid(id)) return Response.json({ error: "not-found" }, { status: 404 });
  const read = async () => must(await db().from("turns").select("id").eq("conversation_id", id).eq("user_id", user.id).limit(100)).map((row) => row.id as string);
  let ids = await read();
  if (ids.length === 0) return Response.json({ error: "not-found" }, { status: 404 });
  for (; ids.length > 0; ids = await read()) await deleteTurns(user.id, ids);
  return Response.json({ deleted: true });
});
