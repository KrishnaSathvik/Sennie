import { z } from "zod";
import { db, must, withUser } from "@/lib/server/db";

const bodySchema = z.object({ kind: z.enum(["microphone", "camera", "terms", "memory", "insights"]), granted: z.boolean() });

export const POST = withUser(async (request, user) => {
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "bad-request" }, { status: 400 });
  must(await db().from("users").upsert({ id: user.id }).select("id"));
  must(await db().from("consent_records").insert({ user_id: user.id, ...parsed.data }).select("id"));
  return Response.json(parsed.data);
});
