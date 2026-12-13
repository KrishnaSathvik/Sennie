import { db, isUuid, must, withUser } from "@/lib/server/db";
import { notFound } from "@/lib/server/patterns";

export const DELETE = withUser<{ params: Promise<{ id: string }> }>(async (_request, user, { params }) => {
  const { id } = await params;
  if (!isUuid(id)) return notFound();
  const gone = must(await db().from("moments").delete().eq("id", id).eq("user_id", user.id).select("id"));
  return gone.length ? Response.json({ deleted: true }) : notFound();
});
