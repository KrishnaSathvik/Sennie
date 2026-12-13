import { z } from "zod";
import { db, isUuid, must, withUser } from "@/lib/server/db";

export const PATCH = withUser<{ params: Promise<{ id: string }> }>(async (request, user, { params }) => {
  const { id } = await params;
  const parsed = z.object({ saved: z.boolean() }).safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "bad-request" }, { status: 400 });
  const rows = isUuid(id) ? must(await db().from("research_sources").update(parsed.data).eq("id", id).eq("user_id", user.id).select("id")) : [];
  return rows.length > 0 ? Response.json(parsed.data) : Response.json({ error: "not-found" }, { status: 404 });
});
