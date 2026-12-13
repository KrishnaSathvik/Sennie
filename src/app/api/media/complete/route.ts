import { z } from "zod";
import { db, must, withUser } from "@/lib/server/db";
import { MEDIA_LIMITS } from "@/lib/server/limits";
import type { Media, MediaKind } from "@/lib/types";

const bodySchema = z.object({ id: z.uuid(), peaks: z.array(z.number().min(0).max(1)).max(60).default([]) });

/** Believes the stored file, not the phone, about what arrived. */
export const POST = withUser(async (request, user) => {
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "bad-media" }, { status: 400 });
  const { id, peaks } = parsed.data;
  const { data: row, error } = await db().from("media_assets").select("path, kind, type").eq("id", id).eq("user_id", user.id).maybeSingle();
  if (error) throw new Error(error.message);
  if (!row) return Response.json({ error: "not-found" }, { status: 404 });
  const { data: file } = await db().storage.from("clips").info(row.path);
  if (!file) return Response.json({ error: "not-uploaded" }, { status: 409 });
  if (!file.size || file.size > MEDIA_LIMITS[row.kind as MediaKind].bytes || file.contentType?.split(";")[0] !== row.type) {
    return Response.json({ error: "bad-media" }, { status: 400 });
  }
  const media: Media = must(
    await db().from("media_assets").update({ status: "ready", bytes: file.size, peaks }).eq("id", id).eq("user_id", user.id).select("id, kind, type, seconds, peaks").single(),
  );
  return Response.json(media);
});
