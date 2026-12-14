import { timingSafeEqual } from "node:crypto";
import { db, must } from "@/lib/server/db";
import { removeFiles } from "@/lib/server/turns";

/** Once a day: removes uploads nobody sent, and those still waiting after a reply failed. Two hours is long enough for a retry, and keeps "within about a day" true. Vercel Cron calls this with CRON_SECRET. */
export async function GET(request: Request): Promise<Response> {
  const want = Buffer.from(`Bearer ${process.env.CRON_SECRET ?? ""}`);
  const got = Buffer.from(request.headers.get("authorization") ?? "");
  if (!process.env.CRON_SECRET || want.length !== got.length || !timingSafeEqual(want, got)) return Response.json({ error: "signed-out" }, { status: 401 });
  const old = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
  let removed = 0;
  for (;;) {
    const rows = must(await db().from("media_assets").select("id, path").is("turn_id", null).lt("created_at", old).limit(100));
    if (rows.length === 0) break;
    await removeFiles(rows.map((row) => row.path));
    must(await db().from("media_assets").delete().in("id", rows.map((row) => row.id)).is("turn_id", null).select("id"));
    removed += rows.length;
  }
  // Uploads that arrived after their row was gone. No row leads to them any more. The rest of a long list waits for tomorrow.
  for (let part = 0; part < 20; part++) {
    const lost = must(await db().rpc("lost_files", { p_before: old })) as { path: string }[];
    if (lost.length === 0) break;
    await removeFiles(lost.map((file) => file.path));
    removed += lost.length;
  }
  return Response.json({ removed });
}
