import { z } from "zod";
import { db, isUuid, must, withUser } from "@/lib/server/db";
import { MEMORY_FIELDS, toMemory } from "@/lib/server/memories";

type Context = { params: Promise<{ id: string }> };
const bodySchema = z.object({ content: z.string().trim().min(1).max(300), enabled: z.boolean() }).partial();
const missing = () => Response.json({ error: "not-found" }, { status: 404 });

export const PATCH = withUser<Context>(async (request, user, { params }) => {
  const { id } = await params;
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success || Object.keys(parsed.data).length === 0) return Response.json({ error: "bad-request" }, { status: 400 });
  if (!isUuid(id)) return missing();
  const change = { ...parsed.data, ...(parsed.data.content ? { edited: true } : {}) };
  const rows = must(await db().from("memories").update(change).eq("id", id).eq("user_id", user.id).select(MEMORY_FIELDS));
  return rows.length > 0 ? Response.json(toMemory(rows[0])) : missing();
});

export const DELETE = withUser<Context>(async (_request, user, { params }) => {
  const { id } = await params;
  if (!isUuid(id)) return missing();
  const rows = must(await db().from("memories").delete().eq("id", id).eq("user_id", user.id).select("id"));
  return rows.length > 0 ? Response.json({ deleted: true }) : missing();
});
