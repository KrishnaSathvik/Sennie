import "server-only";
import { after } from "next/server";
import type { ActivityKind } from "@/lib/activities";
import { localMoment } from "@/lib/dates";
import { METRICS } from "@/lib/metrics";
import { buildPatterns, buildSections, counts, daysNeeded, labelKey, periodDays, united, type HistoryGoal, type HistoryTurn } from "@/lib/patterns";
import type { MadeRecord } from "@/lib/practice";
import { CREATION_FIELDS, toCreation, type CreationRow } from "@/lib/server/creations";
import { db, must } from "@/lib/server/db";
import { readTitles } from "@/lib/server/titles";
import { workQueue } from "@/lib/server/worker";
import type { Goal, Measurement, Moment, PatternSection, PatternsView, Period, Source } from "@/lib/types";

/** Reads page after page until one comes back empty, so nothing is cut off at the server's row limit. */
export async function readAll<T>(page: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T[]> {
  const rows: T[] = [];
  for (;;) {
    const next = must(await page(rows.length, rows.length + 999)) as T[];
    if (next.length === 0) return rows;
    rows.push(...next);
  }
}

export const MOMENT_FIELDS = "id, turn_id, media_id, start_ms, end_ms, note, created_at";
export type MomentRow = { id: string; turn_id: string; media_id: string; start_ms: number; end_ms: number | null; note: string; created_at: string };
export const toMoment = (row: MomentRow): Moment => ({
  id: row.id,
  turnId: row.turn_id,
  mediaId: row.media_id,
  startMs: row.start_ms,
  endMs: row.end_ms,
  note: row.note,
  createdAt: row.created_at,
});

export const GOAL_FIELDS = "id, content, activity_kind, status, created_at";
export type GoalRow = { id: string; content: string; activity_kind: ActivityKind | null; status: Goal["status"]; created_at: string };
export const toGoal = (row: GoalRow): Goal => ({
  id: row.id,
  content: row.content,
  kind: row.activity_kind,
  status: row.status,
  createdAt: row.created_at,
});

const HISTORY_FIELDS = `id, conversation_id, created_at, local_day, crisis, sensitive, request_text, call_id,
  calls(id, local_day, seconds),
  turn_topics(name),
  media_assets!media_assets_turn_id_fkey(id, kind, seconds),
  moments(${MOMENT_FIELDS}),
  research_runs(research_sources(id, url, title, publisher, excerpt, saved)),
  activities(id, kind, label, title, language, media_id, start_ms, end_ms, excluded, measure, projects(id, name),
    practice_targets(id, name, reference_media_id),
    measurements(metric, value, unit, start_ms, end_ms, method, method_version, quality, reference_id))`;

type MeasurementRow = Pick<Measurement, "metric" | "value" | "unit" | "method" | "quality"> & {
  method_version: string;
  start_ms: number | null;
  end_ms: number | null;
  reference_id: string | null;
};
type HistoryRow = {
  id: string;
  conversation_id: string;
  created_at: string;
  local_day: string;
  crisis: boolean;
  sensitive: boolean;
  turn_topics: { name: string }[];
  request_text: string;
  call_id: string | null;
  calls: { id: string; local_day: string; seconds: number } | null;
  media_assets: HistoryTurn["media"];
  moments: MomentRow[];
  research_runs: { research_sources: Source[] }[];
  activities: {
    id: string;
    kind: ActivityKind;
    label: string | null;
    title: string;
    language: string | null;
    media_id: string | null;
    start_ms: number | null;
    end_ms: number | null;
    excluded: boolean;
    measure: boolean;
    projects: { id: string; name: string } | null;
    practice_targets: { id: string; name: string; reference_media_id: string | null } | null;
    measurements: MeasurementRow[];
  }[];
};

/** Nobody types or records in a call, so words with neither were said live. Calls from before their length was kept have none. */
function callOf(row: HistoryRow): HistoryTurn["call"] {
  if (row.calls) return { id: row.calls.id, day: row.calls.local_day, seconds: row.calls.seconds };
  return row.request_text === "" && row.media_assets.length === 0 ? { id: `${row.conversation_id} ${row.local_day}`, day: row.local_day, seconds: 0 } : null;
}

/** Only a stretch of its recording, from where Astra heard it begin to where it heard it end. */
function partOf({ media_id, start_ms, end_ms }: HistoryRow["activities"][number], { media_assets }: HistoryRow): boolean {
  const length = (media_assets.find((item) => item.id === media_id)?.seconds ?? 0) * 1000;
  return (start_ms ?? 0) > 0 || (end_ms !== null && end_ms < length - 1000);
}

/** With insights off, nothing that was measured is read. */
function toHistoryTurn(row: HistoryRow, insights: boolean): HistoryTurn {
  return {
    id: row.id,
    conversationId: row.conversation_id,
    at: row.created_at,
    day: row.local_day,
    typed: row.request_text !== "",
    call: callOf(row),
    apart: row.crisis || (row.sensitive && !row.activities.some((item) => !item.excluded)),
    topics: row.turn_topics.map((topic) => topic.name),
    media: row.media_assets,
    moments: row.moments.map(toMoment),
    sources: row.research_runs.flatMap((run) => run.research_sources),
    activities: [...row.activities]
      .sort((a, b) => (a.start_ms ?? 0) - (b.start_ms ?? 0))
      .map((item) => ({
        id: item.id,
        kind: item.kind,
        label: item.label,
        title: item.title,
        language: item.language,
        mediaId: item.media_id,
        startMs: item.start_ms,
        endMs: item.end_ms,
        // Danger is never counted. Something painful only when they themselves put it back in.
        excluded: item.excluded || row.crisis,
        project: item.projects,
        target: item.practice_targets && {
          id: item.practice_targets.id,
          name: item.practice_targets.name,
          referenceMediaId: item.practice_targets.reference_media_id,
        },
        measurements: !insights || !item.measure || row.crisis || row.sensitive
          ? []
          : item.measurements.map((found) => ({
              metric: found.metric,
              label: found.metric,
              value: found.value,
              unit: found.unit,
              startMs: found.start_ms,
              endMs: found.end_ms,
              method: `${found.method} ${found.method_version}`,
              quality: found.quality === "valid" && (METRICS[found.metric]?.fromWords || (found.metric === "activity_seconds" && partOf(item, row))) ? "estimated" : found.quality,
              referenceId: found.reference_id,
            })),
      })),
  };
}

export async function insightsOn(userId: string): Promise<boolean> {
  const { data, error } = await db().from("users").select("insights_enabled").eq("id", userId).maybeSingle();
  if (error) throw new Error(error.message);
  return data?.insights_enabled ?? true;
}

type Range = { starts: string; ends: string };

export async function readTurns(userId: string, insights: boolean, range?: Range): Promise<HistoryTurn[]> {
  const rows = await readAll<HistoryRow>((from, to) => {
    let query = db().from("turns").select(HISTORY_FIELDS).eq("user_id", userId);
    if (range) query = query.gte("local_day", range.starts).lte("local_day", range.ends);
    return query.order("created_at").order("id").range(from, to);
  });
  return united(rows.map((row) => toHistoryTurn(row, insights)));
}

/** Only the turns asked for, and only if they are this person's. */
export async function readTurnsById(userId: string, insights: boolean, ids: string[]): Promise<HistoryTurn[]> {
  const rows = must(await db().from("turns").select(HISTORY_FIELDS).eq("user_id", userId).in("id", ids)) as unknown as HistoryRow[];
  return united(rows.map((row) => toHistoryTurn(row, insights)));
}

async function readGoals(userId: string, zone: string): Promise<HistoryGoal[]> {
  const rows = await readAll<GoalRow & { source_turn_id: string | null; done_at: string | null }>((from, to) =>
    db().from("goals").select(`${GOAL_FIELDS}, source_turn_id, done_at`).eq("user_id", userId).order("created_at").order("id").range(from, to),
  );
  return rows.map((row) => ({
    ...toGoal(row),
    turnId: row.source_turn_id,
    doneDay: row.done_at && localMoment(zone, new Date(row.done_at)).day,
  }));
}

/** What Sennie made for them. Not what came out of a talk that is kept apart or that they left out. */
async function readMade(userId: string, zone: string): Promise<MadeRecord[]> {
  type Row = CreationRow & { turns: { conversation_id: string; activities: { excluded: boolean }[] } };
  const rows = await readAll<Row>((from, to) =>
    db().from("creations").select(`${CREATION_FIELDS}, turns!inner(conversation_id, activities(excluded))`).eq("user_id", userId).eq("turns.sensitive", false).eq("turns.crisis", false).order("created_at").order("id").range(from, to),
  );
  const day = (at: string) => localMoment(zone, new Date(at)).day;
  return rows
    .filter(({ turns: { activities } }) => activities.length === 0 || activities.some((item) => !item.excluded))
    .map((row) => {
      const item = toCreation(row);
      return {
        ...item,
        conversationId: row.turns.conversation_id,
        day: day(row.created_at),
        usedDay: row.used_at && day(row.used_at),
        finishedDay: row.finished_at && day(row.finished_at),
        tries: item.tries.map((each) => ({ day: day(each.at), at: each.at })),
      };
    });
}

/** Only reads and counts. Opening the page or choosing other days never asks an AI anything. */
export async function readPatterns(userId: string, period: Period, zone: string): Promise<PatternsView> {
  const today = localMoment(zone).day;
  const insights = await insightsOn(userId);
  const [turns, goals, made] = await Promise.all([readTurns(userId, insights, daysNeeded(today, period) ?? undefined), readGoals(userId, zone), readMade(userId, zone)]);
  const view = buildPatterns({ turns, goals, made }, today, period, insights);
  // Nothing lately is not the same as nothing ever.
  return view.empty && period !== "all" ? { ...view, empty: !(await readTurns(userId, false)).some(counts) } : view;
}

/** One kind of activity. Null when there is nothing of that kind in those days. */
export async function readSection(userId: string, kind: ActivityKind, label: string | null, zone: string, period: Period): Promise<PatternSection | null> {
  const today = localMoment(zone).day;
  const range = period === "all" ? undefined : periodDays(today, period);
  const insights = await insightsOn(userId);
  const [turns, goals, made] = await Promise.all([readTurns(userId, insights, range), readGoals(userId, zone), readMade(userId, zone)]);
  const { starts, ends } = range ?? { starts: "0000-01-01", ends: today };
  const section = buildSections({ turns, goals, made }, starts, ends, insights, Infinity).find((item) => item.kind === kind && labelKey(item.label) === labelKey(label));
  if (!section) return null;
  // Small talk has no name of its own, so it is called what its conversation is called.
  const nameless = section.widgets.flatMap((widget) => (widget.type === "sessions" ? widget.items.filter((item) => !item.title) : []));
  const titles = await readTitles(userId, nameless.map((item) => item.conversationId));
  for (const item of nameless) item.title = titles.get(item.conversationId) ?? "";
  return section;
}

/**
 * Measures recordings again. One that is already waiting or running is left alone, and
 * changing the status is what claims it, so two requests at once queue it only once.
 */
export async function requeue(userId: string, media: { id: string; turnId: string }[]): Promise<boolean> {
  // Danger and painful things are never measured, also not later, and nor is anything that was not practice.
  const wanted = must(
    await db().from("activities").select("media_id, turns!inner(crisis, sensitive)").eq("user_id", userId).eq("measure", true).eq("turns.crisis", false).eq("turns.sensitive", false).in("media_id", media.map((item) => item.id)),
  );
  const may = new Set(wanted.map((row) => row.media_id as string));
  media = media.filter((item) => may.has(item.id));
  if (media.length === 0 || !(await insightsOn(userId))) return false;
  const added = must(
    await db()
      .from("analysis_runs")
      .upsert(media.map(({ id, turnId }) => ({ user_id: userId, turn_id: turnId, media_id: id })), { onConflict: "media_id", ignoreDuplicates: true })
      .select("id"),
  );
  const again = must(
    await db()
      .from("analysis_runs")
      .update({ status: "queued", attempts: 0, problem: null, finished_at: null })
      .eq("user_id", userId)
      .in("media_id", media.map(({ id }) => id))
      .in("status", ["done", "failed"])
      .select("id"),
  );
  for (const { id } of [...added, ...again]) {
    const { error } = await db().rpc("queue_run", { p_run: id });
    if (error) {
      // Otherwise it would say it is waiting for ever.
      await db().from("analysis_runs").update({ status: "failed" }).eq("id", id);
      throw new Error(error.message);
    }
  }
  after(workQueue);
  return true;
}

/** The id of a project or target with this name, made when it is new. Capitals do not matter. */
export async function idForName(table: "projects" | "practice_targets", owner: { user_id: string; kind?: ActivityKind }, name: string): Promise<string> {
  const find = async () => {
    const rows = await readAll<{ id: string; name: string }>((from, to) =>
      db().from(table).select("id, name").match(owner).order("id").range(from, to),
    );
    return rows.find((row) => row.name.toLowerCase() === name.toLowerCase())?.id;
  };
  const known = await find();
  if (known) return known;
  const { data, error } = await db().from(table).insert({ ...owner, name }).select("id").single();
  if (data) return data.id;
  // Someone else's request may have made it a moment ago.
  const made = await find();
  if (!made) throw new Error(error.message);
  return made;
}

export const notFound = () => Response.json({ error: "not-found" }, { status: 404 });
export const badRequest = () => Response.json({ error: "bad-request" }, { status: 400 });
