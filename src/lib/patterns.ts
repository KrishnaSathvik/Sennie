import { ACTIVITY_KINDS, ACTIVITY_LABELS, FAMILY_OF, nameOf, PRACTICE_KINDS, type ActivityKind } from "./activities.ts";
import type { BlockType } from "./blocks.ts";
import { addDays } from "./dates.ts";
import { eligible, formatMetric, METRICS, showFirst, type MetricDefinition } from "./metrics.ts";
import { madeIn, practiceIn, type MadeRecord } from "./practice.ts";
import type { Comparison, Counts, Goal, Measurement, MediaKind, Moment, PatternSection, PatternsView, Period, Quality, Slot, Source, Widget } from "./types.ts";

// What the database knows, before anything is counted.
export type HistoryActivity = {
  id: string;
  kind: ActivityKind;
  label: string | null;
  title: string;
  language: string | null;
  mediaId: string | null;
  startMs: number | null;
  endMs: number | null;
  project: { id: string; name: string } | null;
  target: { id: string; name: string; referenceMediaId: string | null } | null;
  excluded: boolean;
  measurements: (Measurement & { referenceId: string | null })[];
};
export type HistoryTurn = {
  id: string;
  conversationId: string;
  at: string;
  day: string;
  /** They wrote something. */
  typed: boolean;
  /** The live call it was said in. Without a length when that was never kept. */
  call: { id: string; day: string; seconds: number } | null;
  /** Danger, or something painful they did not put back in themselves. It counts nowhere. */
  apart: boolean;
  topics: string[];
  media: { id: string; kind: MediaKind; seconds: number }[];
  activities: HistoryActivity[];
  moments: Moment[];
  sources: Source[];
};
export type HistoryGoal = Goal & { turnId: string | null; doneDay: string | null };
export type History = { turns: HistoryTurn[]; goals: HistoryGoal[]; made: MadeRecord[] };

type Item = { turn: HistoryTurn; activity: HistoryActivity; media: HistoryTurn["media"][number] | null };
type Span = { mediaId: string; start: number; end: number };
type Basis = { type: "target" | "project" | "language"; key: string; name: string };

/** These only count when there is a recording. Asking about the piano is not playing it. */
const RECORDED_KINDS: readonly ActivityKind[] = ["singing", "instrument_practice", "physical_activity", "music_creation"];
/** These are spoken, so a live call will do as well. */
const SPOKEN_KINDS: readonly ActivityKind[] = ["speaking_practice", "interview_practice"];
const TOPIC_KINDS: readonly ActivityKind[] = ["personal_conversation", "learning", "general_question", "other"];
const SESSIONS_SHOWN = 10;
const GROUPS_SHOWN = 3;
const TRENDS_SHOWN = 4;

const CALENDAR_DAYS = 84;

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const count = (amount: number, one: string, many = `${one}s`) => `${amount} ${amount === 1 ? one : many}`;
const distinct = <T>(values: T[]) => new Set(values).size;
const total = (values: number[]) => values.reduce((sum, value) => sum + value, 0);
const list = (names: string[]) => new Intl.ListFormat("en").format(names);
const round = (value: number) => Math.round(value * 10) / 10;
const byTime = (a: { at: string; id: string }, b: { at: string; id: string }) => Date.parse(a.at) - Date.parse(b.at) || a.id.localeCompare(b.id);

function groupBy<T>(values: T[], key: (value: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const value of values) {
    const group = groups.get(key(value));
    if (group) group.push(value);
    else groups.set(key(value), [value]);
  }
  return groups;
}

export function duration(seconds: number): string {
  const whole = Math.round(seconds);
  if (whole < 60) return `${whole} s`;
  const minutes = Math.round(whole / 60);
  if (minutes < 60) return `${minutes} min`;
  return minutes % 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : `${minutes / 60} h`;
}

/** `first` is the first day anything was shared, for all of it. */
export function periodDays(today: string, period: Period, first = today): { starts: string; ends: string } {
  return { starts: period === "all" ? (first < today ? first : today) : addDays(today, period === "week" ? -6 : -29), ends: today };
}

/** The days the page needs. Some go further back than was asked for, only to see how long something had been left. Null is all of them. */
export const daysNeeded = (today: string, period: Period) => (period === "all" ? null : { starts: addDays(today, 1 - CALENDAR_DAYS), ends: today });

// Counting -------------------------------------------------------------------

const timed = (media: Item["media"]) => media !== null && media.kind !== "image";

/** Everything that counts: not left out, and recorded when the kind needs a recording. */
function itemsOf(turn: HistoryTurn): Item[] {
  return turn.activities
    .filter((activity) => !activity.excluded)
    .map((activity) => ({ turn, activity, media: turn.media.find((media) => media.id === activity.mediaId) ?? null }))
    .filter((item) => timed(item.media) || !(RECORDED_KINDS.includes(item.activity.kind) || (SPOKEN_KINDS.includes(item.activity.kind) && !turn.call)));
}

/** A turn where everything was left out counts nowhere. */
export const counts = (turn: HistoryTurn) => !turn.apart && (turn.activities.length === 0 || turn.activities.some((activity) => !activity.excluded));

function sharedIn(turn: HistoryTurn) {
  return turn.media.filter((media) => {
    const about = turn.activities.filter((activity) => activity.mediaId === media.id);
    return (about.length === 0 || about.some((activity) => !activity.excluded));
  });
}

function spanOf({ activity, media }: Item): Span | null {
  if (!media || !timed(media)) return null;
  const length = media.seconds * 1000;
  const start = Math.min(activity.startMs ?? 0, length);
  const end = Math.min(activity.endMs ?? length, length);
  return end > start ? { mediaId: media.id, start, end } : null;
}

/** Seconds covered, counting anything that overlaps once. */
function covered(spans: (Span | null)[]): number {
  let ms = 0;
  for (const group of groupBy(spans.filter((span) => span !== null), (span) => span.mediaId).values()) {
    let reached = 0;
    for (const { start, end } of group.sort((a, b) => a.start - b.start)) {
      ms += Math.max(0, end - Math.max(start, reached));
      reached = Math.max(reached, end);
    }
  }
  return ms / 1000;
}

const aboutOf = (turn: HistoryTurn, mediaId: string) => turn.activities.filter((activity) => activity.mediaId === mediaId);

/** The file knows how long it is. Only where one recording holds different things does Astra's idea of where each begins and ends count. */
const isWhole = ({ turn, activity, media }: Item) => media !== null && aboutOf(turn, media.id).every((other) => !other.excluded && groupOf(other) === groupOf(activity));

const secondsOf = (items: Item[]) =>
  Math.round(covered(items.map((item) => (timed(item.media) && isWhole(item) ? { mediaId: item.media!.id, start: 0, end: item.media!.seconds * 1000 } : spanOf(item)))));
/** Some of that time rests on where Astra heard one thing end and another begin. */
const isRough = (items: Item[]) => items.some((item) => timed(item.media) && !isWhole(item));
const lengthOf = (items: Item[]) => `${isRough(items) ? "About " : ""}${duration(secondsOf(items))}`;

/** How much of the recordings of one sort was not left out. */
function recorded(turns: HistoryTurn[], kind: MediaKind): number {
  return total(
    turns.flatMap((turn) =>
      sharedIn(turn).filter((media) => media.kind === kind).map((media) => {
        const spans = (these: HistoryActivity[]) => covered(these.map((activity) => spanOf({ turn, activity, media })));
        const about = aboutOf(turn, media.id);
        return media.seconds - (spans(about) - spans(about.filter((activity) => !activity.excluded)));
      }),
    ),
  );
}

/** Everything that is counted about some days. `turns` may hold more, and only those that count are used. */
function countsIn(all: HistoryTurn[], made: MadeRecord[], starts: string, ends: string): Counts {
  const inside = (day: string) => day >= starts && day <= ends;
  const turns = all.filter((turn) => inside(turn.day) && counts(turn));
  // A call belongs to the day it began.
  const calls = [...new Map(turns.flatMap((turn) => (turn.call && inside(turn.call.day) ? [[turn.call.id, turn.call] as const] : []))).values()];
  const shared = (kind: MediaKind) => total(turns.map((turn) => sharedIn(turn).filter((media) => media.kind === kind).length));
  const practice = turns.flatMap(itemsOf).filter((item) => PRACTICE_KINDS.includes(item.activity.kind));
  return {
    activeDays: distinct(turns.map((turn) => turn.day)),
    conversations: distinct(turns.map((turn) => turn.conversationId)),
    calls: calls.length,
    liveSeconds: Math.round(total(calls.map((call) => call.seconds))),
    texts: turns.filter((turn) => turn.typed).length,
    audios: shared("audio"),
    audioSeconds: Math.round(recorded(turns, "audio")),
    videos: shared("video"),
    videoSeconds: Math.round(recorded(turns, "video")),
    photos: shared("image"),
    practice: distinct(practice.map((item) => `${sessionOf(item)} ${groupOf(item.activity)}`)),
    practiceSeconds: secondsOf(practice),
    practiceRough: isRough(practice),
    made: madeIn(made, starts, ends),
  };
}

/** One conversation on one day is one sitting. */
const sessionOf = ({ turn }: Item) => `${turn.conversationId} ${turn.day}`;

// Measurements ---------------------------------------------------------------

/** The measurements of one activity that may be shown. */
export function usable(activity: Pick<HistoryActivity, "kind" | "target" | "measurements">) {
  return activity.measurements.filter((item) => {
    const metric = METRICS[item.metric];
    if (!metric || item.quality === "unreliable" || !Number.isFinite(item.value)) return false;
    // Left from before a correction, or measured against an older reference.
    if (!metric.kinds.includes(activity.kind)) return false;
    return !metric.needsReference || (item.referenceId !== null && item.referenceId === activity.target?.referenceMediaId);
  });
}

/** Overlapping parts of one recording would be added up twice, so only the longest of them is used. */
function withoutOverlaps(items: Item[]): Item[] {
  const length = (span: Span | null) => (span ? span.end - span.start : 0);
  const kept: { item: Item; span: Span | null }[] = [];
  for (const next of items.map((item) => ({ item, span: spanOf(item) })).sort((a, b) => length(b.span) - length(a.span))) {
    const { span } = next;
    if (!span || !kept.some((k) => k.span?.mediaId === span.mediaId && k.span.start < span.end && span.start < k.span.end)) kept.push(next);
  }
  return kept.map(({ item }) => item);
}

function combine(metric: MetricDefinition, items: Item[]): { value: number; quality: Quality; method: string } | null {
  const found = withoutOverlaps(items).flatMap(({ activity }) => {
    const all = usable(activity);
    const item = all.find((measurement) => measurement.metric === metric.id);
    if (!item) return [];
    const weight =
      metric.id === "articulation_rate"
        ? (all.find((measurement) => measurement.metric === "speech_seconds")?.value ?? 0)
        : (item.endMs ?? 0) - (item.startMs ?? 0);
    return [{ value: item.value, quality: item.quality, method: item.method, weight }];
  });
  if (!found.length) return null;
  const quality = found.some((item) => item.quality === "estimated") ? "estimated" : "valid";
  const { method } = found[0];
  const values = found.map((item) => item.value).sort((a, b) => a - b);
  if (found.length === 1) return { value: values[0], quality, method };
  switch (metric.aggregate) {
    case "sum":
      return { value: total(values), quality, method };
    case "mean":
      return { value: total(values) / values.length, quality, method };
    case "median": {
      const middle = Math.floor(values.length / 2);
      return { value: values.length % 2 ? values[middle] : (values[middle - 1] + values[middle]) / 2, quality, method };
    }
    case "ratio": {
      // Words over time: each rate times its own time gives the words back.
      const time = total(found.map((item) => item.weight));
      return time > 0 ? { value: total(found.map((item) => item.value * item.weight)) / time, quality, method } : null;
    }
  }
}

const shown = (metric: MetricDefinition, { value, quality }: { value: number; quality: Quality }) =>
  `${quality === "estimated" && value !== 0 ? "About " : ""}${formatMetric(metric.id, value)}`;

// Comparing ------------------------------------------------------------------

function languageName(language: string): string {
  const code = language.trim().split(/[-_]/)[0];
  if (!/^[a-z]{2,3}$/i.test(code)) return capital(language.trim());
  return new Intl.DisplayNames("en", { type: "language" }).of(code.toLowerCase()) ?? language;
}

/** What makes two recordings comparable, or null when nothing does. */
export function basisOf(activity: Pick<HistoryActivity, "kind" | "language" | "project" | "target">): Basis | null {
  const { kind, target, project } = activity;
  const make = (type: Basis["type"], id: string, name: string): Basis => ({ type, key: `${kind}:${type}:${id}`, name });
  if (kind === "language_learning") {
    if (!activity.language?.trim()) return null;
    const language = languageName(activity.language);
    if (target) return make("target", `${target.id}:${language}`, `${target.name}, ${language}`);
    if (project) return make("project", `${project.id}:${language}`, `${project.name}, ${language}`);
    return make("language", language, language);
  }
  if (target) return make("target", target.id, target.name);
  if (kind === "speaking_practice" || kind === "interview_practice") return null;
  return project ? make("project", project.id, project.name) : null;
}

/** How long a recording is, or how long someone spoke in it, says when they pressed stop and not how it went. It is shown beside a recording, never as a change. */
const LENGTHS = ["activity_seconds", "speech_seconds"];

const comparableMetrics = (kind: ActivityKind, basis: Basis): MetricDefinition[] =>
  eligible(kind).filter((metric) => !LENGTHS.includes(metric.id) && (basis.type === "target" || !metric.needsTarget));

/** The recording to play for one turn, or null when there is nothing to hear. */
const heardIn = (items: Item[]) => items.find((item) => timed(item.media))?.media?.id ?? null;

/** One entry per turn, oldest first. Several parts of one recording are still one recording. */
const byTurn = (items: Item[]) =>
  [...groupBy(items, (item) => item.turn.id).values()].sort((a, b) => byTime(a[0].turn, b[0].turn));

function compareTurns(kind: ActivityKind, basis: Basis, first: Item[], latest: Item[]): Comparison | null {
  const rows = comparableMetrics(kind, basis).sort((a, b) => showFirst(a) - showFirst(b)).flatMap((metric) => {
    const [before, after] = [combine(metric, first), combine(metric, latest)];
    // Two ways of measuring can differ where the playing did not.
    return before && after && before.method === after.method
      ? [{ metric: metric.id, label: metric.label, unit: metric.unit, first: round(before.value), latest: round(after.value), estimated: before.quality === "estimated" || after.quality === "estimated" }]
      : [];
  });
  if (!rows.length) return null;
  const point = (items: Item[]) => ({ turnId: items[0].turn.id, at: items[0].turn.at, mediaId: heardIn(items) });
  return { basis: basis.name, first: point(first), latest: point(latest), rows };
}

const bases = (items: Item[]) =>
  groupBy(items.filter((item) => timed(item.media) && basisOf(item.activity)), (item) => basisOf(item.activity)!.key);

/** Two turns, if they hold the same thing. The older one comes first. */
export function compare(a: HistoryTurn, b: HistoryTurn): Comparison | null {
  if (a.id === b.id) return null;
  const [first, latest] = [a, b].sort(byTime).map((turn) => bases(itemsOf(turn)));
  let best: Comparison | null = null;
  for (const [key, items] of first) {
    const others = latest.get(key);
    if (!others) continue;
    const found = compareTurns(items[0].activity.kind, basisOf(items[0].activity)!, items, others);
    if (found && found.rows.length > (best?.rows.length ?? 0)) best = found;
  }
  return best;
}

/** The other turns that hold the same piece, exercise, language or project, oldest first. */
export function comparableTurns(turn: HistoryTurn, others: HistoryTurn[]): { turnId: string; at: string; title: string }[] {
  const mine = bases(itemsOf(turn));
  return others
    .filter((other) => other.id !== turn.id)
    .sort(byTime)
    .flatMap((other) => {
      const same = [...bases(itemsOf(other))].find(([key]) => mine.has(key));
      return same ? [{ turnId: other.id, at: other.at, title: titleOf(same[1][0].activity) }] : [];
    });
}

function trends(kind: ActivityKind, basis: Basis, turns: Item[][]): Widget[] {
  const possible = comparableMetrics(kind, basis).flatMap((metric) => {
    const found = turns.flatMap((items) => {
      const one = combine(metric, items);
      return one ? [{ items, one }] : [];
    });
    const points = found
      .filter(({ one }) => one.method === found[found.length - 1].one.method)
      .map(({ items, one }) => ({ turnId: items[0].turn.id, mediaId: heardIn(items), at: items[0].turn.at, value: round(one.value), quality: one.quality }));
    return points.length >= metric.minimumSamples ? [{ metric, points }] : [];
  });
  // A flat line says nothing.
  const rank = ({ metric }: { metric: MetricDefinition }) => showFirst(metric);
  const moves = possible.filter(({ points }) => points.some((point) => point.value !== points[0].value));
  const ranked = (moves.length ? moves : possible).sort((a, b) => rank(a) - rank(b));
  const best = ranked.filter((item) => rank(item) < 3).slice(0, TRENDS_SHOWN);
  return (best.length ? best : ranked.slice(0, 1)).map(({ metric, points }) => ({
    type: "trend",
    label: metric.label,
    about: metric.about,
    unit: metric.unit,
    basis: basis.name,
    points,
  }));
}

// Sections -------------------------------------------------------------------

/** Something outside the listed kinds is its own thing, so it gets its own section instead of a shared pile. */
function groupOf({ kind, label }: Pick<HistoryActivity, "kind" | "label">): string {
  return kind === "other" && label ? `other:${labelKey(label)}` : kind;
}
/** "Harbor painting", "The harbor painting" and "harbor-painting" are one thing. C and C# are not, and nor are Étude 1 and Étude 2. */
export const nameKey = (name: string) => name.normalize("NFKC").toLowerCase().replace(/['’]/g, "").replace(/[^\p{L}\p{M}\p{N}#+♯♭]+/gu, " ").trim().replace(/^(?:the|my) (?=.)/, "");
/** Here one or many makes no difference either: "Card tricks" and "card trick". */
export const labelKey = (label: string | null) => nameKey(label ?? "").replace(/(?<=\p{L}{3})s$/u, "");

/**
 * Two projects or pieces whose names differ only in how they are written become one. The one they chose a version to match for
 * is kept, or else the oldest, and numbers against any other reference are left out by `usable`.
 */
export function united(turns: HistoryTurn[]): HistoryTurn[] {
  const projects = new Map<string, NonNullable<HistoryActivity["project"]>>();
  const targets = new Map<string, NonNullable<HistoryActivity["target"]>>();
  const keyOf = ({ kind, target }: HistoryActivity) => `${kind} ${nameKey(target!.name) || target!.id}`;
  const projectKey = ({ project }: HistoryActivity) => nameKey(project!.name) || project!.id;
  for (const activity of [...turns].sort(byTime).flatMap((turn) => turn.activities)) {
    if (activity.project && !projects.has(projectKey(activity))) projects.set(projectKey(activity), activity.project);
    if (!activity.target) continue;
    const known = targets.get(keyOf(activity));
    if (!known || (!known.referenceMediaId && activity.target.referenceMediaId)) targets.set(keyOf(activity), activity.target);
  }
  return turns.map((turn) => ({
    ...turn,
    activities: turn.activities.map((activity) => ({
      ...activity,
      project: activity.project && projects.get(projectKey(activity))!,
      target: activity.target && targets.get(keyOf(activity))!,
    })),
  }));
}
const placeOf = (group: string) => ACTIVITY_KINDS.findIndex((kind) => group.split(":")[0] === kind);

const titleOf = (activity: HistoryActivity) => activity.title || activity.target?.name || activity.project?.name || nameOf(activity);

type Stat = { label: string; value: string; about?: string };

function measuredStats(kind: ActivityKind, items: Item[]): Stat[] {
  const measured = items.filter((item) => usable(item.activity).some((found) => found.metric !== "activity_seconds"));
  const metrics = eligible(kind).filter((metric) => metric.id !== "activity_seconds");
  const single = byTurn(measured).length === 1;
  // Across several recordings only totals and weighted rates mean anything.
  const usedHere = single ? metrics : metrics.filter((metric) => !metric.needsTarget && ["sum", "ratio"].includes(metric.aggregate));
  const language = ({ activity }: Item) => (kind === "language_learning" && activity.language ? languageName(activity.language) : "");
  const groups = groupBy(measured, language);
  return [...groups].flatMap(([name, group]) =>
    usedHere.flatMap((metric) => {
      const found = combine(metric, group);
      return found ? [{ label: groups.size > 1 && name ? `${metric.label}, ${name}` : metric.label, value: shown(metric, found), about: metric.about }] : [];
    }),
  );
}

/** Recordings with nothing to compare them to are shown one by one. */
function separateStats(kind: ActivityKind, turns: Item[][]): Widget[] {
  const metrics = eligible(kind).filter((metric) => metric.needsTarget || !["sum", "ratio"].includes(metric.aggregate));
  return turns
    .map((items): Widget & { type: "stats" } => ({
      type: "stats",
      items: metrics.flatMap((metric) => {
        const found = combine(metric, items);
        return found ? [{ label: `${metric.label}, ${titleOf(items[0].activity)}`, value: shown(metric, found), about: metric.about }] : [];
      }),
    }))
    .filter((widget) => widget.items.length > 0)
    .slice(0, GROUPS_SHOWN);
}

function evidence(kind: ActivityKind, items: Item[]): Widget[] {
  const measured = items.filter((item) => timed(item.media) && usable(item.activity).length > 0);
  const groups = [...bases(measured).values()].map(byTurn);
  // Takes made one after the other on one day are tries, not progress, so a change needs another day.
  const overDays = (turns: Item[][]) => turns[0][0].turn.day !== turns[turns.length - 1][0].turn.day;
  const together = groups.filter(overDays);
  const newest = (turns: Item[][]) => turns[turns.length - 1][0].turn;
  together.sort((a, b) => byTime(newest(b), newest(a)));
  const widgets = together.slice(0, GROUPS_SHOWN).flatMap((turns): Widget[] => {
    const basis = basisOf(turns[0][0].activity)!;
    const comparison = compareTurns(kind, basis, turns[0], turns[turns.length - 1]);
    return [...trends(kind, basis, turns), ...(comparison ? [{ type: "compare" as const, comparison }] : [])];
  });
  if (!RECORDED_KINDS.includes(kind) || byTurn(measured).length < 2) return widgets;
  const alone = [
    ...groups.filter((turns) => !overDays(turns)).flat(),
    ...byTurn(measured.filter((item) => !basisOf(item.activity))),
  ].sort((a, b) => byTime(b[0].turn, a[0].turn));
  return [...widgets, ...separateStats(kind, alone)];
}

/** What came up in more than one conversation. Several messages about it in the same one are still one. */
function topicsOf(turns: HistoryTurn[]): { name: string; count: number }[] {
  const seen = groupBy(turns.flatMap((turn) => turn.topics.map((topic) => ({ name: topic.trim(), talk: turn.conversationId, at: turn.at, id: turn.id }))), (topic) => labelKey(topic.name));
  return [...seen]
    .map(([key, found]) => ({ key, name: capital([...found].sort(byTime)[0].name), count: distinct(found.map((topic) => topic.talk)) }))
    .filter(({ key, count }) => key && count >= 2)
    .map(({ name, count }) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
    .slice(0, 8);
}

function projectsOf(items: Item[]): (Widget & { type: "projects" })["items"] {
  return [...groupBy(items.filter((item) => item.activity.project), (item) => item.activity.project!.id).values()]
    .map((group) => {
      const turnIds = byTurn(group).map(([{ turn }]) => turn.id).reverse();
      return { ...group[0].activity.project!, sessions: distinct(group.map(sessionOf)), seconds: secondsOf(group), turnIds };
    })
    .sort((a, b) => b.sessions - a.sessions || a.name.localeCompare(b.name));
}

/** A moment belongs to whatever was going on at that point. */
function momentGroup(moment: Moment, items: Item[]): string | undefined {
  const here = items.filter((item) => item.activity.mediaId === moment.mediaId);
  const during = here.find((item) => {
    const span = spanOf(item);
    return span && span.start <= moment.startMs && moment.startMs < span.end;
  });
  const item = during ?? here[0] ?? items[0];
  return item && groupOf(item.activity);
}

/** Its own section first, then where it came up. A goal about something not done lately stays away. */
function goalGroup(goal: HistoryGoal, groups: string[], items: Item[]): string | undefined {
  if (goal.kind && goal.kind !== "other" && groups.includes(goal.kind)) return goal.kind;
  const from = items.find((item) => item.turn.id === goal.turnId);
  const source = from && groupOf(from.activity);
  if (source || goal.kind) return source;
  return groups.includes("personal_conversation") ? "personal_conversation" : groups[0];
}

const COUNTED: Partial<Record<ActivityKind, string>> = Object.fromEntries(PRACTICE_KINDS.map((kind) => [kind, "session"]));

/** Practice comes in sessions. Anything else is so many conversations it came up in. */
const sessionsIn = (kind: ActivityKind, items: Item[]) => distinct(items.map((item) => (COUNTED[kind] ? sessionOf(item) : item.turn.conversationId)));

function stats(kind: ActivityKind, sessions: number, items: Item[]): Stat[] {
  const days = distinct(items.map((item) => item.turn.day));
  const seconds = secondsOf(items);
  const recordings = byTurn(items.filter((item) => timed(item.media))).length;
  return [
    { label: `${COUNTED[kind] ? "Session" : "Conversation"}${sessions === 1 ? "" : "s"}`, value: String(sessions) },
    { label: `${days === 1 ? "Day" : "Days"}${PRACTICE_KINDS.includes(kind) ? " practiced" : ""}`, value: String(days) },
    ...(recordings ? [{ label: recordings === 1 ? "Recording" : "Recordings", value: String(recordings) }] : []),
    ...(seconds ? [{ label: "Recorded", value: lengthOf(items) }] : []),
    ...measuredStats(kind, items),
  ];
}

function summary(kind: ActivityKind, sessions: number, items: Item[]): string {
  const days = distinct(items.map((item) => item.turn.day));
  const seconds = secondsOf(items);
  return `${count(sessions, COUNTED[kind] ?? "conversation")}${days > 1 ? ` on ${days} days` : ""}${seconds ? `, ${lengthOf(items).toLowerCase()} recorded` : ""}`;
}

/** The name they gave it or the language, when it is the same one all along. Otherwise what they have in common. */
function sectionTitle(kind: ActivityKind, label: string | null, items: Item[]): string {
  const named = items.map((item) => item.activity.label);
  if (label === null && named.every((name) => name && labelKey(name) === labelKey(named[0]))) return capital(named[named.length - 1]!);
  const languages = new Set(items.map((item) => item.activity.language?.trim() && languageName(item.activity.language)));
  if (kind === "language_learning" && languages.size === 1 && [...languages][0]) return `${[...languages][0]} practice`;
  return capital(nameOf({ kind, label }));
}

/** Small talk in a call is answered without working out what it was. It was a conversation, and that is all it is called. */
function smallTalk(turns: HistoryTurn[], items: Item[]): Item[] {
  const known = new Set(items.map((item) => item.turn.conversationId));
  return turns
    .filter((turn) => turn.call && turn.activities.length === 0 && !known.has(turn.conversationId))
    .map((turn) => ({
      turn,
      media: null,
      activity: { id: turn.id, kind: "personal_conversation", label: null, title: "", language: null, mediaId: null, startMs: null, endMs: null, project: null, target: null, excluded: false, measurements: [] },
    }));
}

/** Each recording by itself, because it can be played. Everything else once for each conversation and day. Newest first. */
const entriesOf = (items: Item[]) =>
  [...groupBy(items, (item) => sessionOf(item)).values()]
    .flatMap((group) => {
      const played = byTurn(group.filter((item) => timed(item.media)));
      return played.length ? played : [group];
    })
    .sort((a, b) => byTime(b[0].turn, a[0].turn))
    .map((parts) => ({
      turnId: parts[0].turn.id,
      conversationId: parts[0].turn.conversationId,
      mediaId: heardIn(parts),
      title: parts.map((item) => item.activity.title || item.activity.target?.name || item.activity.project?.name).find(Boolean) ?? "",
      at: parts[0].turn.at,
      seconds: secondsOf(parts),
      rough: isRough(parts),
    }));

const MUSICAL: readonly BlockType[] = ["music", "tone", "frets"];

/** Only kinds that were really used get a section, the most used first. */
export function buildSections({ turns: all, goals, made }: History, starts: string, ends: string, measured = true, sessionsShown = SESSIONS_SHOWN): PatternSection[] {
  const turns = all.filter((turn) => turn.day >= starts && turn.day <= ends && counts(turn)).sort(byTime);
  // A message nobody could name is part of the talk it was said in, and only a thing of its own when that talk holds nothing else.
  const every = turns.flatMap(itemsOf);
  const bare = ({ activity, media }: Item) => activity.kind === "other" && !activity.label && !activity.title && !media;
  const known = new Set(every.filter((item) => !bare(item)).map((item) => item.turn.conversationId));
  const named = every.filter((item) => !bare(item) || !known.has(item.turn.conversationId));
  const items = [...named, ...smallTalk(turns, named)].sort((a, b) => byTime(a.turn, b.turn));
  const groups = groupBy(items, (item) => groupOf(item.activity));
  const names = [...groups.keys()].sort((a, b) => placeOf(a) - placeOf(b) || a.localeCompare(b));
  const itemsIn = groupBy(items, (item) => item.turn.id);
  const placed = (turnId: string) => itemsIn.get(turnId) ?? [];
  const moments = turns.flatMap((turn) => turn.moments);
  const turnOf = new Map(turns.map((turn) => [turn.id, turn]));

  /**
   * What a made thing belongs to: what its message was about. Asking for an exercise is not playing, so such a message can have
   * no section, or say nothing about itself. Then it is what they were doing in that talk before, and for music only something musical.
   */
  const homeOf = ({ turnId, block }: MadeRecord): string | undefined => {
    const turn = turnOf.get(turnId);
    const named = [...placed(turnId).map((item) => item.activity), ...(turn?.activities.filter((activity) => !activity.excluded) ?? [])].map(groupOf);
    const own = named.find((group) => group !== "other" && groups.has(group));
    if (own || !turn) return own;
    const musical = MUSICAL.includes(block.type);
    const before = items.filter((item) => item.turn.conversationId === turn.conversationId && byTime(item.turn, turn) < 0 && groupOf(item.activity) !== "other" && (!musical || FAMILY_OF[item.activity.kind] === "music"));
    return before.length ? groupOf(before[before.length - 1].activity) : named.find((group) => groups.has(group));
  };

  return names
    .map((group): PatternSection => {
      const mine = groups.get(group)!;
      const { kind } = mine[0].activity;
      // As it was written last.
      const label = kind === "other" ? mine[mine.length - 1].activity.label : null;
      const inTurns = byTurn(mine).reverse();
      const sessions = sessionsIn(kind, mine);
      const lists: Widget[] = [
        { type: "projects", items: projectsOf(mine) },
        { type: "topics", items: TOPIC_KINDS.includes(kind) ? topicsOf(inTurns.map(([{ turn }]) => turn)) : [] },
        {
          type: "goals",
          items: goals
            .filter((goal) => goalGroup(goal, names, items) === group)
            .map(({ id, content, kind: about, status, createdAt }) => ({ id, content, kind: about, status, createdAt })),
        },
        {
          type: "moments",
          items: moments
            .filter((moment) => momentGroup(moment, placed(moment.turnId)) === group)
            .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)),
        },
        {
          type: "sources",
          items: turns.filter((turn) => placed(turn.id).length > 0 && groupOf(placed(turn.id)[0].activity) === group).flatMap((turn) => turn.sources.filter((source) => source.saved)),
        },
        {
          type: "sessions",
          items: entriesOf(mine).slice(0, sessionsShown),
        },
      ];
      return {
        kind,
        label,
        title: sectionTitle(kind, label, mine),
        summary: summary(kind, sessions, mine),
        seconds: secondsOf(mine),
        rough: isRough(mine),
        sessions,
        latest: inTurns[0][0].turn.at,
        made: practiceIn(made.filter((item) => homeOf(item) === group), starts, ends, measured)?.items ?? [],
        widgets: [
          { type: "stats", items: stats(kind, sessions, mine) },
          ...evidence(kind, mine),
          ...lists.filter((widget) => "items" in widget && widget.items.length > 0),
        ],
      };
    })
    .sort((a, b) => b.sessions - a.sessions || b.seconds - a.seconds);
}

// The whole page --------------------------------------------------------------

/** In the middle of a sentence. The name of a language keeps its capital. */
const plainName = ({ kind, title }: PatternSection) => (kind === "language_learning" && title !== ACTIVITY_LABELS[kind] ? title : title.charAt(0).toLowerCase() + title.slice(1));

/** Something left for this many days and then done again is worth a word. */
const LEFT_DAYS = 14;
const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

const PERIOD_WORDS: Record<Period, string> = { week: " this week", month: " over the last 30 days", all: "" };
/** Never the thing they came back to most, because they are in everything. */
const SMALL_TALK: readonly ActivityKind[] = ["personal_conversation", "general_question", "other"];

/**
 * At most two sentences: what most of it was about, and what else they came back to. The numbers stand elsewhere on the page
 * and are not said again, and neither is what it means or whether it went well. Null when there is nothing the cards do not say.
 */
function lookBack(turns: HistoryTurn[], all: HistoryTurn[], sections: PatternSection[], starts: string, ends: string, period: Period): string[] | null {
  const items = turns.flatMap(itemsOf);
  const daysOf = (these: Item[]) => [...new Set(these.map((item) => item.turn.day))].sort();
  const spread = (these: Item[]) => ({ days: daysOf(these).length, sessions: distinct(these.map(sessionOf)), groups: new Set(these.map((item) => groupOf(item.activity))) });
  const most = (a: { days: number; sessions: number }, b: { days: number; sessions: number }) => b.days - a.days || b.sessions - a.sessions;
  const inSection = (from: Item[], section: PatternSection) => from.filter((item) => groupOf(item.activity) === groupOf(section));

  // A piece or a project they chose a name for says more than the sort of thing it was.
  const nameOfItem = ({ activity }: Item) => (activity.target ?? activity.project)?.name ?? null;
  const named = [...groupBy(items.filter(nameOfItem), (item) => labelKey(nameOfItem(item))).values()].map((mine) => ({ name: nameOfItem(mine[0])!, ...spread(mine) })).sort(most);
  const kinds = sections.filter((section) => !SMALL_TALK.includes(section.kind)).map((section) => ({ section, name: plainName(section), ...spread(inSection(items, section)) })).sort(most);
  const again = named.filter((thing) => thing.days > 1);
  const [first] = again;
  // Only when nothing else, named or not, came up as often.
  const focus = first && [...named.slice(1), ...kinds.filter((kind) => !first.groups.has(groupOf(kind.section)))].every((other) => most(first, other) < 0) ? first : null;

  const sentences: string[] = [];
  if (focus) sentences.push(period === "all" ? `${capital(focus.name)} has been your main focus.` : `${capital(focus.name)} was your main focus${PERIOD_WORDS[period]}.`);
  else {
    // How it was spread over the days, which no number on the page says.
    const often = kinds.find((kind) => PRACTICE_KINDS.includes(kind.section.kind));
    const weeks = often ? distinct(daysOf(inSection(items, often.section)).map((day) => Math.floor(daysBetween(day, ends) / 7))) : 0;
    if (often && again.length === 0 && (period === "week" ? often.days >= 4 : weeks >= 3)) sentences.push(`You made time for ${often.name} ${period === "week" ? "throughout the week" : "over several weeks"}.`);
  }
  const said = new Set<string>(focus ? focus.groups : sentences.length ? [groupOf(kinds.find((kind) => PRACTICE_KINDS.includes(kind.section.kind))!.section)] : []);

  let left: { section: PatternSection; days: number } | undefined;
  if (period !== "all") {
    const before = all.filter((turn) => turn.day < starts).flatMap(itemsOf);
    left = kinds
      .filter(({ section }) => PRACTICE_KINDS.includes(section.kind))
      .map(({ section }) => {
        const [from] = daysOf(inSection(items, section));
        return { section, days: daysBetween(daysOf(inSection(before, section)).at(-1) ?? from, from) };
      })
      .sort((a, b) => b.days - a.days)
      .find((item) => item.days >= LEFT_DAYS);
  }
  const others = again.filter((thing) => thing !== focus);
  const also = (known: boolean) => (known ? "You also" : "You");
  if (left) {
    const group = groupOf(left.section);
    const beside = others.find((thing) => !thing.groups.has(group));
    sentences.push(`${also(sentences.length > 0 && !said.has(group))} picked ${plainName(left.section)} up again after about ${Math.round(left.days / 7)} weeks${beside ? `, and spent time on ${beside.name}` : ""}.`);
  } else {
    const covered = new Set([...said, ...others.flatMap((thing) => [...thing.groups])]);
    const rest = kinds.filter((kind) => kind.days > 1 && PRACTICE_KINDS.includes(kind.section.kind) && !covered.has(groupOf(kind.section)));
    const names = [...rest.slice(0, 1), ...others].slice(0, 2).map((thing) => thing.name);
    // Beside nothing else, the cards already say it.
    if (names.length > 0 && (sentences.length > 0 || others.length > 0)) sentences.push(`${also(sentences.length > 0)} spent time on ${list(names)}${sentences.length > 0 ? "" : PERIOD_WORDS[period]}.`);
  }
  const known = new Set(named.map((thing) => labelKey(thing.name)));
  const topics = topicsOf(turns).filter((topic) => !known.has(labelKey(topic.name))).slice(0, 2).map((topic) => topic.name);
  if (topics.length && sentences.length < 2) sentences.push(`${list(topics)} came up in more than one conversation.`);
  return sentences.length ? sentences.slice(0, 2) : null;
}

const DAYS_AS_DAYS = 31;
const DAYS_AS_WEEKS = 182;

/** A bar for each day, then for each 7 days, then for each month, so there are never too many. */
function stretches(starts: string, ends: string): { unit: PatternsView["chart"]["unit"]; parts: { starts: string; ends: string }[] } {
  const length = Math.round((Date.parse(ends) - Date.parse(starts)) / 86_400_000) + 1;
  const parts: { starts: string; ends: string }[] = [];
  if (length > DAYS_AS_WEEKS) {
    for (let from = `${starts.slice(0, 7)}-01`; from <= ends; from = `${addDays(from, 31).slice(0, 7)}-01`) parts.push({ starts: from, ends: addDays(`${addDays(from, 31).slice(0, 7)}-01`, -1) });
    return { unit: "month", parts };
  }
  const step = length > DAYS_AS_DAYS ? 7 : 1;
  // Counted back from today, so the last one is whole.
  for (let last = ends; last >= starts; last = addDays(last, -step)) parts.unshift({ starts: addDays(last, 1 - step), ends: last });
  return { unit: step === 7 ? "week" : "day", parts };
}

function slotOf(turns: HistoryTurn[], made: MadeRecord[], starts: string, ends: string): Slot {
  const did = buildSections({ turns, goals: [], made: [] }, starts, ends);
  return { starts, ends, counts: countsIn(turns, made, starts, ends), did: did.map(({ kind, label, title, sessions }) => ({ kind, label, title, sessions })) };
}

const CALENDAR_LEAST = 4;

/** Day by day, beside bars of a week or a month each, once there are some weeks to look back on. */
function calendarOf(turns: HistoryTurn[], made: MadeRecord[], today: string): Slot[] | null {
  const from = addDays(today, 1 - CALENDAR_DAYS);
  const days = [...groupBy(turns.filter((turn) => turn.day >= from && turn.day <= today), (turn) => turn.day)].sort(([a], [b]) => a.localeCompare(b));
  if (days.length < CALENDAR_LEAST || days[0][0] > addDays(days[days.length - 1][0], -13)) return null;
  return days.map(([day, those]) => slotOf(those, made, day, day));
}

/** `measured`: whether measuring is on. Off, the measurements are not in the history either. */
export function buildPatterns(history: History, today: string, period: Period, measured = true): PatternsView {
  const all = history.turns.filter(counts);
  const first = all.reduce((least, turn) => (turn.day < least ? turn.day : least), today);
  const { starts, ends } = periodDays(today, period, first);
  const turns = all.filter((turn) => turn.day >= starts && turn.day <= ends);
  const goals = history.goals.filter((goal) => goal.status !== "done" || (goal.doneDay !== null && goal.doneDay >= starts && goal.doneDay <= ends));
  const sections = buildSections({ ...history, turns, goals }, starts, ends, measured);
  const counted = countsIn(turns, history.made, starts, ends);
  const made = practiceIn(history.made, starts, ends, measured);
  const { unit, parts } = stretches(starts, ends);
  const inPart = (part: { starts: string; ends: string }) => turns.filter((turn) => turn.day >= part.starts && turn.day <= part.ends);
  return {
    period,
    starts,
    ends,
    sample: false,
    empty: all.length === 0,
    counts: counted,
    chart: { unit, slots: parts.map((part) => slotOf(inPart(part), history.made, part.starts, part.ends)) },
    calendar: period === "all" && unit !== "day" ? calendarOf(all, history.made, today) : null,
    sections,
    made,
    lookingBack: lookBack(turns, all, sections, starts, ends, period),
  };
}
