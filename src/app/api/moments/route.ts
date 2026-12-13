import { z } from "zod";
import { db, isUuid, must, withUser } from "@/lib/server/db";
import { badRequest, MOMENT_FIELDS, notFound, readAll, toMoment, type MomentRow } from "@/lib/server/patterns";

export const GET = withUser(async (_request, user) => {
  const rows = await readAll<MomentRow>((from, to) =>
    db().from("moments").select(MOMENT_FIELDS).eq("user_id", user.id).order("created_at", { ascending: false }).order("id").range(from, to),
  );
  return Response.json(rows.map(toMoment));
});

const ms = z.number().int().min(0).max(86_400_000);
const Body = z
  .strictObject({
    turnId: z.string().refine(isUuid),
    mediaId: z.string().refine(isUuid),
    startMs: ms,
    endMs: ms.nullish(),
    note: z.string().trim().max(500).default(""),
  })
  .refine((body) => body.endMs == null || body.endMs > body.startMs);

export const POST = withUser(async (request, user) => {
  const body = Body.safeParse(await request.json().catch(() => null));
  if (!body.success) return badRequest();
  const { turnId, mediaId, startMs, endMs, note } = body.data;
  // Once saved, a recording belongs to one turn, so this checks the turn as well.
  const { data: media, error } = await db()
    .from("media_assets")
    .select("kind, seconds, turns!media_assets_turn_id_fkey!inner(user_id)")
    .eq("id", mediaId)
    .eq("turn_id", turnId)
    .eq("user_id", user.id)
    .eq("turns.user_id", user.id)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!media) return notFound();
  // Half a second of slack: players and files disagree a little about length.
  const last = media.kind === "image" ? 0 : media.seconds * 1000 + 500;
  if (startMs > last || (endMs ?? 0) > last) return badRequest();
  const row = must(
    await db()
      .from("moments")
      .insert({ user_id: user.id, turn_id: turnId, media_id: mediaId, start_ms: startMs, end_ms: endMs ?? null, note })
      .select(MOMENT_FIELDS)
      .single(),
  );
  return Response.json(toMoment(row as MomentRow));
});
