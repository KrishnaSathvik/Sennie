import { z } from "zod";
import { db, isUuid, must, withUser } from "@/lib/server/db";
import { forget, MEMORY_FIELDS, toMemory } from "@/lib/server/memories";

type Context = { params: Promise<{ id: string }> };
const bodySchema = z.object({ content: z.string().trim().min(1).max(300), enabled: z.boolean() }).partial();
const missing = () => Response.json({ error: "not-found" }, { status: 404 });

export const PATCH = withUser<Context>(async (request, user, { params }) => {
  const { id } = await params;
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success || Object.keys(parsed.data).length === 0) return Response.json({ error: "bad-request" }, { status: 400 });
  if (!isUuid(id)) return missing();
  const { content } = parsed.data;
  const old = content === undefined ? null : must(await db().from("memories").select("content").eq("id", id).eq("user_id", user.id)).at(0);
  const change = { ...parsed.data, ...(parsed.data.content ? { edited: true } : {}) };
  const rows = must(await db().from("memories").update(change).eq("id", id).eq("user_id", user.id).select(MEMORY_FIELDS));
  if (rows.length === 0) return missing();
  // Corrected: the old words were wrong, so they are not learned again. The talk itself is fine.
  if (old && old.content.toLowerCase() !== content!.toLowerCase()) await forget(user.id, { content: old.content, turnId: null });
  return Response.json(toMemory(rows[0]));
});

export const DELETE = withUser<Context>(async (_request, user, { params }) => {
  const { id } = await params;
  if (!isUuid(id)) return missing();
  const note = must(await db().from("memories").select("content, source_turn_id").eq("id", id).eq("user_id", user.id)).at(0);
  if (!note) return missing();
  await forget(user.id, { content: note.content, turnId: note.source_turn_id });
  must(await db().from("memories").delete().eq("id", id).eq("user_id", user.id).select("id"));
  return Response.json({ deleted: true });
});
