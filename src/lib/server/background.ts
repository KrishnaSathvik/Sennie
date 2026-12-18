import "server-only";
import { db, must } from "@/lib/server/db";
import type { Background } from "@/lib/server/astra";
import { nameOf, type ActivityKind } from "@/lib/activities";
import type { Creation } from "@/lib/blocks";
import { countryOf, helpInWords } from "@/lib/help";
import { claimFor, listed, onScreen } from "@/lib/server/creations";
import { sharedBefore } from "@/lib/server/earlier";
import { heardPart, notThere } from "@/lib/reply-stream";
import { pickOlder, RECENT, type Older } from "@/lib/context";

/** Words to search with, safe to put in a query. */
const wordsIn = (text: string, shortest: number) => (text.match(/[\p{L}\p{N}]+/gu) ?? []).filter((word) => word.length >= shortest).slice(0, 8);

/** What Sennie knows before it listens. Text only, newest first, and short. */
export async function gatherBackground(
  userId: string,
  conversationId: string,
  typed: string,
  zone: string,
  earlier: Background["earlier"] | null,
  memoryOn: boolean,
  /** What a private talk says is on its screen. */
  shownHere: Creation[] = [],
  /** What a private talk picked from its own older messages, on the screen. Nothing saved is read for it. */
  privateBefore?: Background["before"],
  /** Only what was there by then: something made later for a message keeps to that message, whatever was said since. */
  upTo?: string,
): Promise<Background & { made: Creation[] }> {
  const when = new Intl.DateTimeFormat("en-US", { timeZone: zone, dateStyle: "full", timeStyle: "short" }).format(new Date());
  const mine = (table: string, fields: string) => db().from(table).select(fields).eq("user_id", userId);
  const [{ talk, before }, made] = earlier
    ? [{ talk: earlier, before: privateBefore ?? [] }, shownHere]
    : await Promise.all([recent(userId, conversationId, typed, upTo), onScreen(userId, conversationId, memoryOn, upTo)]);
  // A private talk keeps nothing, so there is nothing of it to fetch, and nothing else is offered to it.
  const [said, shared] = earlier
    ? [null, []]
    : await Promise.all([
        db().from("turns").select("id, crisis").eq("user_id", userId).eq("conversation_id", conversationId).limit(500).then(must),
        sharedBefore(userId, conversationId, zone, memoryOn),
      ]);
  const here = said && new Set(said.map((row) => row.id as string));
  const always = { when, help: helpInWords(countryOf(zone)), afterDanger: said?.some((row) => row.crisis) ?? false };
  const shown = listed(made, here);
  if (!memoryOn) return { ...always, memories: [], memoryIds: [], goals: [], names: [], sessions: [], matches: [], earlier: talk, before, shown, made, shared };

  // Only from talks that may come up by themselves: nothing painful, nothing they left out of their patterns, and
  // nothing whose note they deleted.
  const words = wordsIn(typed, 4);
  const [memories, goals, projects, targets, labels, topics, sessions, matches] = await Promise.all([
    mine("memories", "id, content").eq("enabled", true).order("mentioned_at", { ascending: false }).limit(30),
    mine("goals", "content").eq("status", "active").limit(10),
    mine("projects", "name, activities!inner(excluded)").eq("activities.excluded", false).order("created_at", { ascending: false }).limit(20),
    mine("practice_targets", "name, activities!inner(excluded)").eq("activities.excluded", false).order("created_at", { ascending: false }).limit(20),
    mine("activities", "label, turns!inner(sensitive, let_be)").eq("excluded", false).eq("turns.sensitive", false).eq("turns.let_be", false).not("label", "is", null).order("created_at", { ascending: false }).limit(40),
    db().from("turn_topics").select("name, turns!inner(user_id, created_at, sensitive, let_be, activities(excluded))").eq("turns.user_id", userId).eq("turns.sensitive", false).eq("turns.let_be", false).limit(120),
    mine("activities", "kind, label, title, corrected, created_at, turns!inner(conversation_id, let_be, observations(description), activities(excluded, corrected))")
      .eq("excluded", false)
      .eq("turns.let_be", false)
      .eq("turns.crisis", false)
      .eq("turns.sensitive", false)
      .neq("turns.conversation_id", conversationId)
      .order("created_at", { ascending: false })
      .limit(8),
    words.length > 0
      ? mine("turns", "created_at, request_text, transcript, reply, activities(excluded)")
          .eq("let_be", false)
          .eq("crisis", false) // Never brought up again by Sennie.
          .eq("sensitive", false)
          .neq("conversation_id", conversationId)
          .textSearch("search", words.join(" | "), { config: "simple" })
          .order("created_at", { ascending: false })
          .limit(12)
      : { data: [], error: null },
  ]);
  const names = (result: { data: unknown; error: { message: string } | null }) => (must(result) as { name: string }[]).map((row) => row.name);
  const contents = (result: { data: unknown; error: { message: string } | null }) => (must(result) as { content: string }[]).map((row) => row.content);
  const whole = (turn: { activities: { excluded: boolean }[] }) => !turn.activities.some((item) => item.excluded);
  type Session = { kind: ActivityKind; label: string | null; title: string; corrected: boolean; created_at: string; turns: { observations: { description: string }[]; activities: { excluded: boolean; corrected: boolean }[] } };
  type Match = { created_at: string; request_text: string; transcript: string; reply: string; activities: { excluded: boolean }[] };
  type Topic = { name: string; turns: { activities: { excluded: boolean }[] } };
  return {
    ...always,
    memories: contents(memories),
    memoryIds: (must(memories) as unknown as { id: string }[]).map((row) => row.id),
    goals: contents(goals),
    names: [...new Set([...names(projects), ...names(targets), ...(must(labels) as unknown as { label: string }[]).map((row) => row.label), ...(must(topics) as unknown as Topic[]).filter((row) => whole(row.turns)).map((row) => row.name)])].slice(0, 60),
    sessions: (must(sessions) as unknown as Session[]).map(
      (row) =>
        // Once they corrected what it was, the old title and what was noticed under the old reading no longer stand.
        `${row.created_at.slice(0, 10)}: ${(!row.corrected && row.title) || nameOf(row)}. ${whole(row.turns) && !row.turns.activities.some((item) => item.corrected) ? row.turns.observations.map((item) => item.description).join("; ") : ""}`.slice(0, 300),
    ),
    matches: (must(matches) as unknown as Match[]).filter(whole).slice(0, 3).map(
      (row) => `${row.created_at.slice(0, 10)}: ${`${row.request_text} ${row.transcript}`.trim().slice(0, 300)} (you said: ${row.reply.slice(0, 200)})`,
    ),
    earlier: talk,
    before,
    shown,
    made,
    shared,
  };
}

type Row = { id: string; created_at: string; request_text: string; transcript: string; reply: string; heard_words: number | null; making: string | null; observations: { description: string }[]; activities: { excluded: boolean; corrected: boolean }[] };
const FIELDS = "id, created_at, request_text, transcript, reply, heard_words, making, observations(description), activities(excluded, corrected)";
/** What they said, with what was noticed in it, so "how did I sound?" can be answered later. */
const theirs = (row: Row) => {
  // What was noticed is left out once they corrected what it was: it was noticed under the wrong reading.
  const noticed = row.activities.some((item) => item.corrected) ? "" : row.observations.map((item) => item.description).join("; ");
  return `${`${row.request_text} ${row.transcript}`.trim() || "(shared something)"}${noticed ? ` (you noticed: ${noticed})` : ""}`;
};
/** How many older messages of one talk are looked through. Enough for a long talk, and the database does the rest. */
const LOOKED_THROUGH = 300;

/** The last messages of this talk, whole, and a few older ones that still matter. Only this talk, only theirs. */
async function recent(userId: string, conversationId: string, typed: string, upTo?: string): Promise<{ talk: Background["earlier"]; before: Background["before"] }> {
  const here = () => {
    const query = db().from("turns").select(FIELDS).eq("user_id", userId).eq("conversation_id", conversationId);
    return upTo ? query.lte("created_at", upTo) : query;
  };
  const rows = must(await here().order("created_at", { ascending: false }).limit(RECENT)) as Row[];
  const promised = rows.filter((row) => row.making).map((row) => claimFor(row.id));
  const working = new Set(promised.length > 0 ? must(await db().from("turn_claims").select("turn_id").in("turn_id", promised)).map((row) => row.turn_id as string) : []);
  const talk = rows.reverse().map((row) => ({ you: theirs(row), lilt: heardPart(row.reply, row.heard_words) + (row.making ? notThere(working.has(claimFor(row.id)) ? "working" : "missing") : "") }));
  if (rows.length < RECENT) return { talk, before: [] };

  // Older than those. Nothing painful, nothing whose note they deleted and nothing they left out of their patterns: the same as
  // for anything brought up by itself.
  const older = () =>
    db()
      .from("turns")
      .select(FIELDS)
      .eq("user_id", userId)
      .eq("conversation_id", conversationId)
      .lt("created_at", rows[0].created_at) // The oldest of the last ones: rows are oldest first by now.
      .eq("crisis", false)
      .eq("sensitive", false)
      .eq("let_be", false);
  const [first, latest] = await Promise.all([older().order("created_at").limit(1), older().order("created_at", { ascending: false }).limit(LOOKED_THROUGH)]);
  const seen = new Set<string>();
  const all = [...(must(first) as unknown as Row[]), ...(must(latest) as unknown as Row[]).reverse()]
    .filter((row) => !row.activities.some((item) => item.excluded) && !seen.has(row.id) && seen.add(row.id))
    .map((row): Older => ({ id: row.id, you: theirs(row), lilt: heardPart(row.reply, row.heard_words) }));
  const now = [typed, ...talk.slice(-2).map((turn) => turn.you), talk.at(-1)?.lilt ?? ""].join(" ");
  return { talk, before: pickOlder(all, now).map(({ you, lilt }) => ({ you, lilt })) };
}

/** Their own earlier talks about something, for when they ask about it out loud. Older parts of this talk too, but not its last messages: those are there already. */
export async function recall(userId: string, conversationId: string, about: string): Promise<object[] | string> {
  const words = wordsIn(about, 3);
  // A painful talk could come up by a word it shares with another, so those are never searched.
  const none = "Nothing was found. Talks about something painful or private, or that they left out of their patterns, are never searched. They can open those themselves under earlier talks.";
  if (words.length === 0) return none;
  const [found, last] = await Promise.all([
    db()
      .from("turns")
      .select("id, created_at, request_text, transcript, reply, observations(description), activities(excluded, corrected)")
      .eq("user_id", userId)
      .eq("crisis", false)
      .eq("sensitive", false)
      .eq("let_be", false) // A talk whose note they deleted is not brought back by a search either.
      .textSearch("search", words.join(" | "), { config: "simple" })
      .order("created_at", { ascending: false })
      .limit(20)
      .then(must),
    db().from("turns").select("id").eq("user_id", userId).eq("conversation_id", conversationId).order("created_at", { ascending: false }).limit(RECENT).then(must),
  ]);
  const here = new Set(last.map((row) => row.id as string));
  const rows = found.filter((row) => !here.has(row.id) && !row.activities.some((item) => item.excluded)).slice(0, 5);
  if (rows.length === 0) return none;
  return rows.map((row) => ({
    date: row.created_at.slice(0, 10),
    they_said: `${row.request_text} ${row.transcript}`.trim().slice(0, 1200),
    you_said: row.reply.slice(0, 500),
    you_noticed: row.activities.some((item) => item.corrected) ? "They corrected what this was, so the old notes are left out." : row.observations.map((item) => item.description),
  }));
}

/** Notes how much of a reply they heard, so the next one does not act as if they heard it all. */
export async function markCut(userId: string, conversationId: string, cut: { turn: string; words: number }): Promise<void> {
  must(await db().from("turns").update({ heard_words: cut.words }).eq("id", cut.turn).eq("user_id", userId).eq("conversation_id", conversationId).select("id"));
}
