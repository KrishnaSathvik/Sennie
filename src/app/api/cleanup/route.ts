import { timingSafeEqual } from "node:crypto";
import { db, must } from "@/lib/server/db";
import { GUEST_DAYS } from "@/lib/guests";
import { removeFiles, removeFilesOf } from "@/lib/server/turns";

export const maxDuration = 300;
/** No more guests are begun after this, so that the rest still gets its turn. Those left wait for tomorrow. */
const GUESTS_MS = 150_000;

/** Once a day: removes guests who have been away for long, uploads nobody sent, and those still waiting after a reply failed. Two hours is long enough for a retry, and keeps "within about a day" true. Vercel Cron calls this with CRON_SECRET. */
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
  // Before the lost files, so that anything of theirs without a row goes right after them.
  const away = new Date(Date.now() - GUEST_DAYS * 86_400_000).toISOString();
  const idle = async (who?: string) => must(await db().rpc("idle_guests", { p_before: away, ...(who && { p_user: who }) })) as { id: string }[];
  const began = Date.now();
  let guests = 0;
  for (const { id } of await idle()) {
    if (Date.now() - began > GUESTS_MS) break;
    try {
      if ((await idle(id)).length === 0) continue; // They came back just now, or added an email.
      await removeFilesOf(id);
      const { error } = await db().auth.admin.deleteUser(id);
      if (error) throw new Error(error.message);
      guests++;
    } catch (error) {
      console.error("idle guest", String(error)); // One that fails does not hold up the others.
    }
  }
  // Uploads that arrived after their row was gone. No row leads to them any more. The rest of a long list waits for tomorrow.
  for (let part = 0; part < 20; part++) {
    const lost = must(await db().rpc("lost_files", { p_before: old })) as { path: string }[];
    if (lost.length === 0) break;
    await removeFiles(lost.map((file) => file.path));
    removed += lost.length;
  }
  return Response.json({ removed, guests });
}
