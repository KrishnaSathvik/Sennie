import "server-only";
import type { ActivityKind } from "@/lib/activities";
import { formatMetric, showFirst, METRICS } from "@/lib/metrics";
import { basisOf, compare, type HistoryActivity, type HistoryTurn } from "@/lib/patterns";
import { db, must } from "@/lib/server/db";
import { insightsOn, readTurnsById } from "@/lib/server/patterns";
import type { Measurement, MediaKind, Written } from "@/lib/types";

export type Part = { media_id: string | null; kind: ActivityKind; label: string | null; title: string; language: string | null; start_ms: number | null; end_ms: number | null; project: string | null; target: string | null; /** Whether a number about this part serves them. */ measure: boolean };
/** A measurement and which part of the recording it is about. */
export type Measured = Measurement & { part: Part };

type Numbers = Written["numbers"];
const NUMBERS_SHOWN = 6;

export function numbersOf(measured: Measured[]): Numbers {
  const seen = new Set<string>();
  return measured
    .filter((item) => item.quality !== "unreliable" && METRICS[item.metric] && !seen.has(item.metric) && seen.add(item.metric))
    .sort((a, b) => showFirst(METRICS[a.metric]) - showFirst(METRICS[b.metric]))
    .slice(0, NUMBERS_SHOWN)
    .map((item) => ({ label: METRICS[item.metric].label, value: formatMetric(item.metric, item.value), before: null, rough: item.quality === "estimated" }));
}

type Known = {
  turn_id: string;
  kind: ActivityKind;
  language: string | null;
  projects: { id: string; name: string } | null;
  practice_targets: { id: string; name: string; reference_media_id: string | null } | null;
};

const same = (a: string | null, b: string | undefined) => a !== null && a.toLowerCase() === b?.toLowerCase();

/** The last time they shared the same thing: what was noticed then, and what the measurements say changed. */
export async function sinceBefore(
  turn: { id: string; userId: string; media: { id: string; kind: MediaKind; seconds: number }[] },
  parts: Part[],
  measured: Measured[],
): Promise<{ result: object | string; numbers: Numbers }> {
  const none = { result: "There is no earlier one of the same thing to compare with.", numbers: [] };
  const named = parts.filter((part) => part.target || part.project || part.language);
  if (named.length === 0) return none;
  const known = must(
    await db()
      .from("activities")
      .select("turn_id, kind, language, projects(id, name), practice_targets(id, name, reference_media_id)")
      .eq("user_id", turn.userId)
      .eq("excluded", false)
      .in("kind", named.map((part) => part.kind))
      .order("created_at", { ascending: false })
      .limit(300),
  ) as unknown as Known[];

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
  if (!last) return none;

  const [[before], noticed] = await Promise.all([
    insightsOn(turn.userId).then((insights) => readTurnsById(turn.userId, insights, [last.turn_id])),
    db().from("observations").select("description").eq("turn_id", last.turn_id).order("created_at").then(must),
  ]);
  if (!before) return none;
  const current: HistoryTurn = { id: turn.id, conversationId: "", at: new Date().toISOString(), day: "", typed: false, call: null, apart: false, topics: [], media: turn.media, activities: now, moments: [], sources: [] };
  const rough = new Set([...now, ...before.activities].flatMap((activity) => activity.measurements.filter((item) => item.quality === "estimated").map((item) => item.metric)));
  const numbers = (compare(before, current)?.rows ?? [])
    .filter((row) => row.metric !== "activity_seconds")
    .slice(0, NUMBERS_SHOWN)
    .map((row) => ({ label: row.label, value: formatMetric(row.metric, row.latest), before: formatMetric(row.metric, row.first), rough: rough.has(row.metric) }));
  return {
    result: {
      earlier_one: { date: before.at.slice(0, 10), noticed: (noticed as { description: string }[]).map((row) => row.description) },
      measured: numbers.length > 0 ? numbers.map(({ label, value, before: was, rough }) => ({ label, before: was, now: value, estimated: rough })) : "Nothing could be measured in both.",
    },
    numbers,
  };
}
