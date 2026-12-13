import { db, isUuid, must, withUser } from "@/lib/server/db";

/** A link to one clip that stops working after five minutes. */
export const GET = withUser<{ params: Promise<{ id: string }> }>(async (_request, user, { params }) => {
  const { id } = await params;
  const { data, error } = isUuid(id)
    ? await db().from("turns").select("clip_path").eq("id", id).eq("user_id", user.id).maybeSingle()
    : { data: null, error: null };
  if (error) throw new Error(error.message);
  if (!data) return Response.json({ error: "not-found" }, { status: 404 });
  const { signedUrl } = must(await db().storage.from("clips").createSignedUrl(data.clip_path, 300));
  return Response.json({ url: signedUrl });
});
