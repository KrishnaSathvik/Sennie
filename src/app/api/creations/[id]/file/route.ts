import { db, isUuid, must, withUser } from "@/lib/server/db";
import type { Block } from "@/lib/blocks";

/** Links that stop working after five minutes: one to show it, one to save it under its own name. */
export const GET = withUser<{ params: Promise<{ id: string }> }>(async (_request, user, { params }) => {
  const { id } = await params;
  const row = isUuid(id) ? must(await db().from("creations").select("path, block").eq("id", id).eq("user_id", user.id)).at(0) : undefined;
  if (!row?.path) return Response.json({ error: "not-found" }, { status: 404 });
  const block = row.block as Block;
  const bucket = db().storage.from("clips");
  const name = block.type === "file" ? block.name : `${block.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "picture"}.png`;
  const [show, save] = await Promise.all([bucket.createSignedUrl(row.path, 300), bucket.createSignedUrl(row.path, 300, { download: name })]);
  return Response.json({ url: must(show).signedUrl, save: must(save).signedUrl });
});
