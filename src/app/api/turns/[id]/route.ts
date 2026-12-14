import { db, isUuid, must, withUser } from "@/lib/server/db";
import { deleteTurns, findTurn } from "@/lib/server/turns";

type Context = { params: Promise<{ id: string }> };
const missing = () => Response.json({ error: "not-found" }, { status: 404 });

export const GET = withUser<Context>(async (_request, user, { params }) => {
  const { id } = await params;
  if (!isUuid(id)) return missing();
  // The claim first: it only ends after the turn is saved.
  const claims = must(await db().from("turn_claims").select("turn_id").eq("turn_id", id).eq("user_id", user.id).eq("cancelled", false));
  const saved = await findTurn(id, user.id);
  if (saved) return Response.json({ status: "saved", turn: saved.turn });
  return claims.length > 0 ? Response.json({ status: "working" }) : missing();
});

export const DELETE = withUser<Context>(async (_request, user, { params }) => {
  const { id } = await params;
  if (!isUuid(id) || !(await findTurn(id, user.id))) return missing();
  await deleteTurns(user.id, [id]);
  return Response.json({ deleted: true });
});
