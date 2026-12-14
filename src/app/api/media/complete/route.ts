import { z } from "zod";
import { db, must, withUser } from "@/lib/server/db";
import { GRACE_SECONDS, MEDIA_LIMITS } from "@/lib/server/limits";
import { lengthOf } from "@/lib/server/length";
import { dropMedia } from "@/lib/server/run-turn";
import type { Media, MediaKind } from "@/lib/types";

const bodySchema = z.object({ id: z.uuid(), peaks: z.array(z.number().min(0).max(1)).max(60).default([]) });

/** Believes the stored file, not the phone, about what arrived and how long it is. */
export const POST = withUser(async (request, user) => {
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "bad-media" }, { status: 400 });
  const { id, peaks } = parsed.data;
  const { data: row, error } = await db().from("media_assets").select("path, kind, type, seconds, turn_id").eq("id", id).eq("user_id", user.id).maybeSingle();
  if (error) throw new Error(error.message);
  if (!row || row.turn_id) return Response.json({ error: "not-found" }, { status: 404 });
  const { data: file } = await db().storage.from("clips").info(row.path);
  if (!file) return Response.json({ error: "not-uploaded" }, { status: 409 });
  const limit = MEDIA_LIMITS[row.kind as MediaKind];
  if (!file.size || file.size > limit.bytes || file.contentType?.split(";")[0] !== row.type) return Response.json({ error: "bad-media" }, { status: 400 });

  let measured: { seconds: number; checked: boolean } | null = null;
  if (row.kind !== "image") {
    const seconds = await lengthOf(row.path);
    const refuse = async (why: string) => {
      await dropMedia({ userId: user.id, media: [{ id, path: row.path }] });
      return Response.json({ error: why }, { status: 400 });
    };
    if (seconds === "unreadable") return refuse("bad-media");
    if (seconds !== null && seconds > limit.seconds + GRACE_SECONDS) return refuse("too-long");
    // The worker is down. Sound can still go: its size says how long it can be at most. What a video costs cannot be told that way.
    if (seconds === null && row.kind === "video") return Response.json({ error: "not-measured" }, { status: 503 });
    if (seconds !== null) measured = { seconds, checked: true };
  }
  const media: Media = must(
    await db().from("media_assets").update({ status: "ready", bytes: file.size, peaks, ...measured }).eq("id", id).eq("user_id", user.id).select("id, kind, type, seconds, peaks").single(),
  );
  return Response.json(media);
});
