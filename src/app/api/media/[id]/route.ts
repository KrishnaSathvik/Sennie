import { db, isUuid, must, withUser } from "@/lib/server/db";
import { removeFiles } from "@/lib/server/turns";

type Context = { params: Promise<{ id: string }> };

async function find(id: string, userId: string): Promise<{ path: string; turn_id: string | null } | null> {
  if (!isUuid(id)) return null;
  const { data, error } = await db().from("media_assets").select("path, turn_id").eq("id", id).eq("user_id", userId).maybeSingle();
  if (error) throw new Error(error.message);
  return data;
}
const missing = () => Response.json({ error: "not-found" }, { status: 404 });

/** A link that stops working after five minutes. */
export const GET = withUser<Context>(async (_request, user, { params }) => {
  const media = await find((await params).id, user.id);
  if (!media) return missing();
  const { signedUrl } = must(await db().storage.from("clips").createSignedUrl(media.path, 300));
  return Response.json({ url: signedUrl });
});

/** Throws away something that was never sent. Sent media goes with its turn. */
export const DELETE = withUser<Context>(async (_request, user, { params }) => {
  const { id } = await params;
  const media = await find(id, user.id);
  if (!media) return missing();
  if (media.turn_id) return Response.json({ error: "in-use" }, { status: 409 });
  await removeFiles([media.path]);
  must(await db().from("media_assets").delete().eq("id", id).eq("user_id", user.id).is("turn_id", null).select("id"));
  return Response.json({ deleted: true });
});
