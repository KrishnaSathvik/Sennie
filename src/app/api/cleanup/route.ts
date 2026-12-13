import { timingSafeEqual } from "node:crypto";
import { db, must } from "@/lib/server/db";
import { removeFiles } from "@/lib/server/turns";

/** Once a day: removes uploads nobody sent. Vercel Cron calls this with CRON_SECRET. */
export async function GET(request: Request): Promise<Response> {
  const want = Buffer.from(`Bearer ${process.env.CRON_SECRET ?? ""}`);
  const got = Buffer.from(request.headers.get("authorization") ?? "");
  if (!process.env.CRON_SECRET || want.length !== got.length || !timingSafeEqual(want, got)) return Response.json({ error: "signed-out" }, { status: 401 });
  const old = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  let removed = 0;
  for (;;) {
    const rows = must(await db().from("media_assets").select("id, path").is("turn_id", null).lt("created_at", old).limit(100));
    if (rows.length === 0) return Response.json({ removed });
    await removeFiles(rows.map((row) => row.path));
    must(await db().from("media_assets").delete().in("id", rows.map((row) => row.id)).is("turn_id", null).select("id"));
    removed += rows.length;
  }
}
