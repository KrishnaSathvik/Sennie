import { z } from "zod";
import { stateSchema } from "@/lib/blocks";
import { db, isUuid, must, withUser } from "@/lib/server/db";

type Context = { params: Promise<{ id: string }> };
const bodySchema = z.object({ state: stateSchema.optional(), finished: z.literal(true).optional() });

/** Keeps how they left it. Changing anything counts as having used it. */
export const PATCH = withUser<Context>(async (request, user, { params }) => {
  const { id } = await params;
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "bad-request" }, { status: 400 });
  const rows = isUuid(id) ? must(await db().from("creations").select("used_at, finished_at").eq("id", id).eq("user_id", user.id)) : [];
  if (rows.length === 0) return Response.json({ error: "not-found" }, { status: 404 });
  const now = new Date().toISOString();
  const { state, finished } = parsed.data;
  must(
    await db()
      .from("creations")
      .update({ ...(state ? { state } : {}), used_at: rows[0].used_at ?? now, finished_at: rows[0].finished_at ?? (finished ? now : null) })
      .eq("id", id)
      .eq("user_id", user.id)
      .select("id"),
  );
  return Response.json({ saved: true });
});
