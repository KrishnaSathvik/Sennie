import { z } from "zod";
import { db, must, withUser } from "@/lib/server/db";
import { removeFiles } from "@/lib/server/turns";
import type { Me } from "@/lib/types";

const bodySchema = z
  .object({ voice: z.enum(["calm", "playful", "neutral"]), memoryEnabled: z.boolean(), insightsEnabled: z.boolean() })
  .partial();
const FIELDS = "voice, memory_enabled, insights_enabled";
type Row = { voice: Me["voice"]; memory_enabled: boolean; insights_enabled: boolean };
const toMe = (row: Row): Me => ({ voice: row.voice, memoryEnabled: row.memory_enabled, insightsEnabled: row.insights_enabled });

export const GET = withUser(async (_request, user) => {
  const { data, error } = await db().from("users").select(FIELDS).eq("id", user.id).maybeSingle();
  if (error) throw new Error(error.message);
  return Response.json(toMe((data as Row | null) ?? { voice: "calm", memory_enabled: true, insights_enabled: true }));
});

export const PATCH = withUser(async (request, user) => {
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "bad-request" }, { status: 400 });
  const { voice, memoryEnabled, insightsEnabled } = parsed.data;
  const row = { id: user.id, voice, memory_enabled: memoryEnabled, insights_enabled: insightsEnabled };
  const known = Object.fromEntries(Object.entries(row).filter(([, value]) => value !== undefined));
  return Response.json(toMe(must(await db().from("users").upsert(known).select(FIELDS).single()) as Row));
});

/** Removes every file, then the account, which takes every row with it. */
export const DELETE = withUser(async (_request, user) => {
  // Files brought over from another phone's account sit in that account's folder, so go by the rows first.
  for (;;) {
    const rows = must(await db().from("media_assets").select("id, path").eq("user_id", user.id).limit(100));
    if (rows.length === 0) break;
    await removeFiles(rows.map((row) => row.path));
    must(await db().from("media_assets").delete().in("id", rows.map((row) => row.id)).select("id"));
  }
  for (;;) {
    const rows = must(await db().from("creations").select("id, path").eq("user_id", user.id).not("path", "is", null).limit(100));
    if (rows.length === 0) break;
    await removeFiles(rows.map((row) => row.path));
    must(await db().from("creations").delete().in("id", rows.map((row) => row.id)).select("id"));
  }
  // Then anything left in the person's own folder.
  for (;;) {
    const files = must(await db().storage.from("clips").list(user.id, { limit: 100 }));
    if (files.length === 0) break;
    await removeFiles(files.map((file) => `${user.id}/${file.name}`));
  }
  const { error } = await db().auth.admin.deleteUser(user.id);
  if (error) throw new Error(error.message);
  return Response.json({ deleted: true });
});
