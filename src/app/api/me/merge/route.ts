import { db, userFromToken, withUser } from "@/lib/server/db";

/** Brings the talks from this phone's unsaved account into the one just signed in to. */
export const POST = withUser(async (request, user) => {
  const { from } = await request.json().catch(() => ({}));
  const guest = typeof from === "string" ? await userFromToken(from) : null;
  // Holding the guest's own token is the proof. A real account can never be merged away.
  if (!guest?.is_anonymous || guest.id === user.id) return Response.json({ error: "bad-guest" }, { status: 400 });
  const { error } = await db().rpc("merge_user", { p_from: guest.id, p_to: user.id });
  if (error) throw new Error(error.message);
  const { error: deleteError } = await db().auth.admin.deleteUser(guest.id);
  if (deleteError) console.error("merge cleanup", deleteError.message);
  return Response.json({ merged: true });
});
