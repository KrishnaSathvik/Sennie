import "server-only";
import type { ActivityKind } from "@/lib/activities";
import { formatMetric, showFirst, METRICS } from "@/lib/metrics";
import { basisOf, compare, type HistoryActivity, type HistoryTurn } from "@/lib/patterns";
import { db, must } from "@/lib/server/db";
import type { Earlier } from "@/lib/server/earlier";
import { insightsOn, readTurnsById } from "@/lib/server/patterns";
import type { Measurement, MediaKind, Written } from "@/lib/types";

export type Part = { media_id: string | null; kind: ActivityKind; label: string | null; title: string; language: string | null; start_ms: number | null; end_ms: number | null; project: string | null; target: string | null; /** Whether a number about this part serves them. */ measure: boolean };
/** A measurement and which part of the recording it is about. */
export type Measured = Measurement & { part: Part };

type Numbers = Written["numbers"];
const NUMBERS_SHOWN = 6;

/** `source` names the recording each one is about, when there are several: numbers from two recordings are never one row. */
export function numbersOf(measured: Measured[], source?: (item: Measured) => string): Numbers {
  const seen = new Set<string>();
  const key = (item: Measured) => `${source?.(item) ?? ""} ${item.metric}`;
  return measured
    .filter((item) => item.quality !== "unreliable" && METRICS[item.metric] && !seen.has(key(item)) && seen.add(key(item)))
    .sort((a, b) => showFirst(METRICS[a.metric]) - showFirst(METRICS[b.metric]))
    .slice(0, NUMBERS_SHOWN)
    .map((item) => ({ label: source ? `${METRICS[item.metric].label}, ${source(item)}` : METRICS[item.metric].label, value: formatMetric(item.metric, item.value), before: null, rough: item.quality === "estimated" }));
}

type Known = {
  turn_id: string;
  media_id: string | null;
  kind: ActivityKind;
  language: string | null;
  projects: { id: string; name: string } | null;
  practice_targets: { id: string; name: string; reference_media_id: string | null } | null;
  turns: { conversation_id: string; let_be: boolean };
};

const same = (a: string | null, b: string | undefined) => a !== null && a.toLowerCase() === b?.toLowerCase();

export type Compared = { result: object | string; numbers: Numbers; /** The recording or picture it was held against, when it was found by its name and not chosen. */ mediaId: string | null };

/**
 * What was noticed in an earlier one, and what the measurements say changed. The earlier ones are those Astra chose, or else the
 * last time they shared the same named thing. These are notes and numbers only: the sound or picture itself is attached elsewhere.
 */
export async function sinceBefore(
  turn: { id: string; userId: string; conversationId: string; memoryOn: boolean; media: { id: string; kind: MediaKind; seconds: number }[] },
  parts: Part[],
  measured: Measured[],
  chosen: Earlier[] = [],
): Promise<Compared> {
  const none = { result: "There is no earlier one of the same thing to compare with. It may never have been shared here, or they deleted it or left it out.", numbers: [], mediaId: null };
  const named = parts.filter((part) => part.target || part.project || part.language);
  if (named.length === 0 && chosen.length === 0) return none;
  const query = db()
      .from("activities")
      .select("turn_id, media_id, kind, language, projects(id, name), practice_targets(id, name, reference_media_id), turns!inner(conversation_id, let_be)")
      .eq("user_id", turn.userId)
      .eq("excluded", false)
      // Never a talk about danger or something painful.
      .eq("turns.crisis", false)
      .eq("turns.sensitive", false)
      .in("kind", named.map((part) => part.kind))
      .order("created_at", { ascending: false })
      .limit(300);
  // With memory off, only this talk is looked at.
  const rows = must(await (turn.memoryOn ? query : query.eq("turns.conversation_id", turn.conversationId))) as unknown as Known[];
  // Something looked at once more is not an earlier one of itself.
  // And from another talk never one whose note they deleted.
  const known = rows.filter((row) => !turn.media.some((item) => item.id === row.media_id) && (!row.turns.let_be || row.turns.conversation_id === turn.conversationId));

  const now: HistoryActivity[] = parts.map((part, index) => {
    const project = known.find((row) => same(part.project, row.projects?.name))?.projects ?? null;
    const target = known.find((row) => row.kind === part.kind && same(part.target, row.practice_targets?.name))?.practice_targets ?? null;
    return {
      id: String(index),
      kind: part.kind,
      label: part.label,
      title: part.title,
      language: part.language,
      mediaId: part.media_id,
      startMs: part.start_ms,
      endMs: part.end_ms,
      project,
      target: target && { id: target.id, name: target.name, referenceMediaId: target.reference_media_id },
      excluded: false,
      measurements: measured.filter((item) => item.part === part).map((item) => ({ ...item, referenceId: null })),
    };
  });
  // A piece they named that is new has nothing before it, even when the project it belongs to does.
  const bases = now.flatMap((activity, index) => (parts[index].target && !activity.target ? [] : [basisOf(activity)])).filter((basis) => basis !== null);
  const last = known.find((row) => {
    const theirs = basisOf({ ...row, project: row.projects, target: row.practice_targets && { ...row.practice_targets, referenceMediaId: null } });
    return bases.some((basis) => basis.key === theirs?.key);
  });
  const ids = chosen.length > 0 ? [...new Set(chosen.map((item) => item.turnId))] : last ? [last.turn_id] : [];
  if (ids.length === 0) return none;

  const [found, notes] = await Promise.all([
    insightsOn(turn.userId).then((insights) => readTurnsById(turn.userId, insights, ids)),
    db().from("observations").select("turn_id, description").in("turn_id", ids).order("created_at").then(must) as Promise<{ turn_id: string; description: string }[]>,
  ]);
  if (found.length === 0) return none;
  const current: HistoryTurn = { id: turn.id, conversationId: "", at: new Date().toISOString(), day: "", typed: false, call: null, apart: false, topics: [], media: turn.media, activities: now, moments: [], sources: [] };
  const against = (before: HistoryTurn): Numbers => {
    const rough = new Set([...now, ...before.activities].flatMap((activity) => activity.measurements.filter((item) => item.quality === "estimated").map((item) => item.metric)));
    return (compare(before, current)?.rows ?? [])
      .slice(0, NUMBERS_SHOWN)
      .map((row) => ({ label: row.label, value: formatMetric(row.metric, row.latest), before: formatMetric(row.metric, row.first), rough: rough.has(row.metric) }));
  };
  const all = found.sort((a, b) => a.at.localeCompare(b.at)).map((before) => ({ before, numbers: against(before) }));
  return {
    result: {
      earlier_ones: all.map(({ before, numbers }) => ({
        date: before.at.slice(0, 10),
        noticed: notes.filter((row) => row.turn_id === before.id).map((row) => row.description),
        measured: numbers.length > 0 ? numbers.map(({ label, value, before: was, rough }) => ({ label, before: was, now: value, estimated: rough })) : "Nothing could be measured in both.",
      })),
    },
    // Beside the reply there is room for one earlier value, so it is the latest.
    numbers: all.at(-1)!.numbers,
    mediaId: chosen.length > 0 ? null : (last?.media_id ?? null),
  };
}
