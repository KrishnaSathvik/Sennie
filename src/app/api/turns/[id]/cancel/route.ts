import { db, isUuid, must, withUser } from "@/lib/server/db";

/** Stops a turn being saved. False when there was nothing left to stop. */
export const POST = withUser<{ params: Promise<{ id: string }> }>(async (_request, user, { params }) => {
  const { id } = await params;
  if (!isUuid(id)) return Response.json({ error: "not-found" }, { status: 404 });
  const { data, error } = await db().rpc("cancel_turn", { p_turn: id, p_user: user.id });
  if (error) throw new Error(error.message);
  return Response.json({ cancelled: data === true });
});
