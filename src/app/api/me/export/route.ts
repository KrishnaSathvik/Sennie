import { db, must, withUser } from "@/lib/server/db";

const TABLES = [
  "conversations", "turns", "media_assets", "activities", "observations", "measurements", "analysis_runs", "projects", "practice_targets",
  "moments", "memories", "goals", "research_runs", "research_sources", "feedback", "consent_records", "usage_ledger", "insight_snapshots",
  "creations", "creation_tries", "turn_topics", "daily_usage", "forgotten_notes", "calls",
] as const;
// These have no id of their own to put them in order by.
const ORDER: Record<string, string> = { insight_snapshots: "created_at", feedback: "created_at", daily_usage: "day", turn_topics: "name" };
const DAY = 24 * 60 * 60;

/** Everything Sennie holds about this person. Recordings are links that work for a day. */
export const GET = withUser(async (_request, user) => {
  const all: Record<string, object[]> = {
    profile: [{ email: user.email ?? null, ...must(await db().from("users").select("*").eq("id", user.id)).at(0) }],
  };
  for (const table of TABLES) {
    all[table] = [];
    for (let from = 0; ; from += 1000) {
      // Topics belong to a turn, and only the turn says whose it is.
      const mine = table === "turn_topics" ? db().from(table).select("turn_id, name, turns!inner(user_id)").eq("turns.user_id", user.id).order("turn_id") : db().from(table).select("*").eq("user_id", user.id);
      const rows = must(await mine.order(ORDER[table] ?? "id").range(from, from + 999)) as Record<string, unknown>[];
      all[table].push(...rows.map(({ turns: _, ...row }) => row));
      if (rows.length < 1000) break;
    }
  }
  const media = [...all.media_assets, ...all.creations].filter((item): item is { path: string; link?: string } => Boolean((item as { path: string | null }).path));
  for (let at = 0; at < media.length; at += 100) {
    const part = media.slice(at, at + 100);
    const links = must(await db().storage.from("clips").createSignedUrls(part.map((item) => item.path), DAY));
    part.forEach((item, index) => (item.link = links[index].signedUrl ?? undefined));
  }
  return new Response(JSON.stringify({ exportedAt: new Date().toISOString(), ...all }, null, 2), {
    headers: { "content-type": "application/json", "content-disposition": 'attachment; filename="sennie-export.json"', "cache-control": "no-store" },
  });
});
