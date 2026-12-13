import { z } from "zod";
import { db, isUuid, must, withUser } from "@/lib/server/db";
import { badRequest, notFound, requeue } from "@/lib/server/patterns";

const Body = z.strictObject({ turnId: z.string().refine(isUuid) });

/** How many other recordings are measured again against the new reference, newest first. */
const MEASURED_AGAIN = 20;

export const PUT = withUser(async (request, user) => {
  const body = Body.safeParse(await request.json().catch(() => null));
  if (!body.success) return badRequest();
  const { turnId } = body.data;
  const turns = must(await db().from("turns").select("id").eq("id", turnId).eq("user_id", user.id));
  if (!turns.length) return notFound();

  const recorded = () =>
    db()
      .from("activities")
      .select("turn_id, media_id, target_id, media_assets!inner(kind)")
      .eq("user_id", user.id)
      .eq("excluded", false)
      .in("media_assets.kind", ["audio", "video"]);
  const here = must(await recorded().eq("turn_id", turnId).not("target_id", "is", null).order("start_ms"));
  if (!here.length) return Response.json({ error: "no-target" }, { status: 422 });

  // Usually one. A recording with two pieces in it is the reference for both.
  for (const targetId of new Set(here.map((item) => item.target_id as string))) {
    const mediaId = here.find((item) => item.target_id === targetId)!.media_id as string;
    must(await db().from("practice_targets").update({ reference_media_id: mediaId }).eq("id", targetId).eq("user_id", user.id).select("id"));
    const others = must(
      await recorded().eq("target_id", targetId).neq("media_id", mediaId).order("created_at", { ascending: false }).order("id").limit(200),
    );
    const media = new Map(others.map((item) => [item.media_id as string, { id: item.media_id as string, turnId: item.turn_id as string }]));
    await requeue(user.id, [...media.values()].slice(0, MEASURED_AGAIN));
  }
  return Response.json({ set: true });
});
