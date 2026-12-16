import { z } from "zod";
import { validZone } from "@/lib/dates";
import type { Creation } from "@/lib/blocks";
import { inPieces } from "@/lib/in-pieces";
import { shownSchema } from "@/lib/server/creations";
import { db, isUuid, must, withUser } from "@/lib/server/db";
import { networkOf } from "@/lib/server/limits";
import { makeFor } from "@/lib/server/make";

export const maxDuration = 300;

const bodySchema = z.object({
  private: z
    .object({
      brief: z.string().trim().min(1).max(1500),
      earlier: z.array(z.object({ you: z.string().max(4000), lilt: z.string().max(2000) })).max(6),
      made: shownSchema,
    })
    .optional(),
});

/** Makes what a reply promised for the screen. Safe to ask again: it is only ever made once. */
export const POST = withUser<{ params: Promise<{ id: string }> }>(async (request, user, { params }) => {
  const { id } = await params;
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!isUuid(id) || !parsed.success) return Response.json({ error: "bad-request" }, { status: 400 });
  const profile: { time_zone: string | null; memory_enabled: boolean } = must(await db().from("users").upsert({ id: user.id }).select("time_zone, memory_enabled").single());
  const hidden = parsed.data.private;
  try {
    const result = await makeFor({
      turnId: id,
      userId: user.id,
      network: networkOf(request),
      zone: validZone(profile.time_zone ?? ""),
      memoryOn: profile.memory_enabled && !hidden,
      isPrivate: hidden ? { ...hidden, made: hidden.made as Creation[] } : null,
    });
    if (result === "limit") return Response.json({ error: "limit" }, { status: 429 });
    if (result === "working") return Response.json({ error: "working" }, { status: 409 });
    if (result === "nothing") return Response.json({ error: "not-found" }, { status: 404 });
    return inPieces(JSON.stringify(result)); // The files of a private talk are in here themselves, up to 15 MB each.
  } catch (error) {
    console.error("make", String(error));
    return Response.json({ error: "failed" }, { status: 502 });
  }
});
