import { db, must, withUser } from "@/lib/server/db";

const VOICES = ["calm", "playful", "neutral"];

export const GET = withUser(async (_request, user) => {
  const { data, error } = await db().from("users").select("voice").eq("id", user.id).maybeSingle();
  if (error) throw new Error(error.message);
  return Response.json({ voice: data?.voice ?? "calm" });
});

export const PATCH = withUser(async (request, user) => {
  const { voice } = await request.json().catch(() => ({}));
  if (!VOICES.includes(voice)) return Response.json({ error: "bad-voice" }, { status: 400 });
  must(await db().from("users").upsert({ id: user.id, voice }).select("id").single());
  return Response.json({ voice });
});

/** Removes every clip, then the account, which takes every row with it. */
export const DELETE = withUser(async (_request, user) => {
  const clips = db().storage.from("clips");
  const remove = async (paths: string[]) => {
    if (paths.length > 0) must(await clips.remove(paths));
  };
  // Clips brought over from another phone's account sit in that account's folder, so go by the rows first.
  for (;;) {
    const rows = must(await db().from("turns").select("id, clip_path").eq("user_id", user.id).limit(100));
    if (rows.length === 0) break;
    await remove(rows.map((row) => row.clip_path));
    const { error } = await db().from("turns").delete().in("id", rows.map((row) => row.id));
    if (error) throw new Error(error.message);
  }
  // Then anything left in the person's own folder, such as a clip whose turn never finished.
  for (;;) {
    const files = must(await clips.list(user.id, { limit: 100 }));
    if (files.length === 0) break;
    await remove(files.map((file) => `${user.id}/${file.name}`));
  }
  const { error } = await db().auth.admin.deleteUser(user.id);
  if (error) throw new Error(error.message);
  return Response.json({ deleted: true });
});
