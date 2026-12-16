import { z } from "zod";
import { db, must, withUser } from "@/lib/server/db";
import { GRACE_SECONDS, MEDIA_LIMITS } from "@/lib/server/limits";
import { wakeWorker } from "@/lib/server/worker";

const bodySchema = z
  .object({
    id: z.uuid(),
    kind: z.enum(["audio", "video", "image"]),
    type: z.string(),
    bytes: z.number().int().positive(),
    seconds: z.number().min(0),
    originalSound: z.boolean().default(false),
  })
  .refine(({ kind, type, bytes, seconds }) => {
    const limit = MEDIA_LIMITS[kind];
    return limit.types.includes(type) && bytes <= limit.bytes && seconds <= limit.seconds + GRACE_SECONDS;
  });

const ENDINGS: Record<string, string> = {
  "audio/mp4": "m4a", "audio/webm": "webm", "audio/mpeg": "mp3", "audio/wav": "wav", "audio/ogg": "ogg",
  "video/mp4": "mp4", "video/webm": "webm", "video/quicktime": "mov", "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp",
};
const MOST_WAITING = 12;

/** Allows one upload straight to the private bucket. */
export const POST = withUser(async (request, user) => {
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "bad-media" }, { status: 400 });
  const { id, kind, type, bytes, seconds, originalSound } = parsed.data;
  must(await db().from("users").upsert({ id: user.id }).select("id"));
  // Uploads are free to ask for, so nobody can fill the storage with things they never send.
  const waiting = must(await db().from("media_assets").select("id").eq("user_id", user.id).is("turn_id", null).neq("id", id));
  if (waiting.length >= MOST_WAITING) return Response.json({ error: "too-many" }, { status: 429 });

  const path = `${user.id}/${id}.${ENDINGS[type]}`;
  const { data: existing, error: lookup } = await db().from("media_assets").select("user_id, status").eq("id", id).maybeSingle();
  if (lookup) throw new Error(lookup.message);
  if (existing && (existing.user_id !== user.id || existing.status !== "pending")) return Response.json({ error: "bad-media" }, { status: 409 });
  must(await db().from("media_assets").upsert({ id, user_id: user.id, kind, path, type, bytes, seconds, original_sound: originalSound }).select("id"));
  const { token } = must(await db().storage.from("clips").createSignedUploadUrl(path, { upsert: true }));
  if (kind !== "image") wakeWorker();
  return Response.json({ path, token });
});
