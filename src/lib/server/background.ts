import "server-only";
import { db, must } from "@/lib/server/db";
import type { Background } from "@/lib/server/astra";
import { ACTIVITY_LABELS, type ActivityKind } from "@/lib/activities";

/** What Lilt knows before it listens. Text only, newest first, and short. */
export async function gatherBackground(
  userId: string,
  conversationId: string,
  typed: string,
  zone: string,
  earlier: Background["earlier"] | null,
  memoryOn: boolean,
): Promise<Background> {
  const when = new Intl.DateTimeFormat("en-US", { timeZone: zone, dateStyle: "full", timeStyle: "short" }).format(new Date());
  const mine = (table: string, fields: string) => db().from(table).select(fields).eq("user_id", userId);
  const talk = earlier ?? (await recent(userId, conversationId));
  if (!memoryOn) return { when, memories: [], goals: [], names: [], sessions: [], matches: [], earlier: talk };

  const words = typed.match(/[\p{L}\p{N}]{4,}/gu)?.slice(0, 8) ?? [];
  const [memories, goals, projects, targets, topics, sessions, matches] = await Promise.all([
    mine("memories", "content").eq("enabled", true).order("mentioned_at", { ascending: false }).limit(30),
    mine("goals", "content").eq("status", "active").limit(10),
    mine("projects", "name").order("created_at", { ascending: false }).limit(20),
    mine("practice_targets", "name").order("created_at", { ascending: false }).limit(20),
    db().from("turn_topics").select("name, turns!inner(user_id, created_at)").eq("turns.user_id", userId).limit(120),
    mine("activities", "kind, title, created_at, turns!inner(conversation_id, observations(description))")
      .eq("excluded", false)
      .neq("turns.conversation_id", conversationId)
      .order("created_at", { ascending: false })
      .limit(8),
    words.length > 0
      ? mine("turns", "created_at, request_text, transcript, reply")
          .neq("conversation_id", conversationId)
          .textSearch("search", words.join(" | "), { config: "simple" })
          .order("created_at", { ascending: false })
          .limit(3)
      : { data: [], error: null },
  ]);
  const names = (result: { data: unknown; error: { message: string } | null }) => (must(result) as { name: string }[]).map((row) => row.name);
  const contents = (result: { data: unknown; error: { message: string } | null }) => (must(result) as { content: string }[]).map((row) => row.content);
  type Session = { kind: ActivityKind; title: string; created_at: string; turns: { observations: { description: string }[] } };
  type Match = { created_at: string; request_text: string; transcript: string; reply: string };
  return {
    when,
    memories: contents(memories),
    goals: contents(goals),
    names: [...new Set([...names(projects), ...names(targets), ...names(topics)])].slice(0, 60),
    sessions: (must(sessions) as unknown as Session[]).map(
      (row) =>
        `${row.created_at.slice(0, 10)}: ${row.title || ACTIVITY_LABELS[row.kind]}. ${row.turns.observations.map((item) => item.description).join("; ")}`.slice(0, 300),
    ),
    matches: (must(matches) as unknown as Match[]).map(
      (row) => `${row.created_at.slice(0, 10)}: ${`${row.request_text} ${row.transcript}`.trim().slice(0, 300)} (you said: ${row.reply.slice(0, 200)})`,
    ),
    earlier: talk,
  };
}

async function recent(userId: string, conversationId: string): Promise<Background["earlier"]> {
  const rows = must(
    await db()
      .from("turns")
      .select("request_text, transcript, reply, observations(description)")
      .eq("user_id", userId)
      .eq("conversation_id", conversationId)
      .order("created_at", { ascending: false })
      .limit(6),
  );
  // What it noticed goes along, so "how did I sound?" can be answered a message later.
  return rows.reverse().map((row) => {
    const noticed = row.observations.map((item) => item.description).join("; ");
    return { you: `${`${row.request_text} ${row.transcript}`.trim() || "(shared something)"}${noticed ? ` (you noticed: ${noticed})` : ""}`, lilt: row.reply };
  });
}
