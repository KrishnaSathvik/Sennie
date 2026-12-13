import assert from "node:assert/strict";
import { test } from "node:test";
import { addDays } from "./dates.ts";
import { METRICS } from "./metrics.ts";
import {
  buildPatterns, buildSections, comparableTurns, compare, daysBefore, duration, fingerprint, periodDays, reflectionInput,
  type HistoryActivity, type HistoryGoal, type HistoryTurn,
} from "./patterns.ts";
import { samplePatterns } from "./sample.ts";
import type { PatternSection, Quality, Widget } from "./types.ts";

const today = "2026-12-12";
const piece = { id: "t1", name: "Clair de Lune", referenceMediaId: null as string | null };
let made = 0;

type Part = Partial<Omit<HistoryActivity, "measurements">> & { measured?: Record<string, number>; quality?: Quality; referenceId?: string };

function part(mediaId: string | null, { measured = {}, quality = "valid", referenceId, ...rest }: Part): HistoryActivity {
  return {
    id: `a${++made}`, kind: "personal_conversation", label: null, title: "", language: null, mediaId, startMs: null, endMs: null,
    project: null, target: null, excluded: false, ...rest,
    measurements: Object.entries(measured).map(([metric, value]) => ({
      metric, label: "", value, unit: "", method: "", quality, startMs: rest.startMs ?? 0, endMs: rest.endMs ?? 60_000, referenceId: referenceId ?? null,
    })),
  };
}

function turn(day: string, parts: Part[], rest: Partial<HistoryTurn> & { seconds?: number } = {}): HistoryTurn {
  const id = `turn${String(++made).padStart(4, "0")}`;
  const { seconds = 60, ...more } = rest;
  const media = more.media ?? [{ id: `m-${id}`, kind: "audio" as const, seconds }];
  return {
    id, conversationId: `c-${id}`, at: `${day}T10:00:00Z`, day, topics: [], moments: [], sources: [], ...more, media,
    activities: parts.map((item) => part(item.mediaId === undefined ? (media[0]?.id ?? null) : item.mediaId, item)),
  };
}

const week = (turns: HistoryTurn[], goals: HistoryGoal[] = []) => buildPatterns({ turns, goals }, today, "week");
const section = (view: { sections: PatternSection[] }, kind: string) => view.sections.find((item) => item.kind === kind);
function widgets<T extends Widget["type"]>(from: PatternSection | undefined, type: T) {
  return (from?.widgets ?? []).filter((item): item is Widget & { type: T } => item.type === type);
}
const stat = (from: PatternSection | undefined, label: string) =>
  widgets(from, "stats").flatMap((item) => item.items).find((item) => item.label === label)?.value;
const playing = (day: string, measured: Record<string, number>, more: Part = {}) => turn(day, [{ kind: "instrument_practice", target: piece, measured, ...more }]);

test("periods are the last 7 days, the calendar month and the calendar year", () => {
  assert.deepEqual(periodDays(today, "week"), { starts: "2026-12-06", ends: today });
  assert.deepEqual(periodDays("2028-02-29", "month"), { starts: "2028-02-01", ends: "2028-02-29" });
  assert.deepEqual(periodDays("2026-01-31", "month"), { starts: "2026-01-01", ends: "2026-01-31" });
  assert.deepEqual(periodDays(today, "year"), { starts: "2026-01-01", ends: "2026-12-31" });
  assert.equal(buildPatterns({ turns: [], goals: [] }, today, "year").overview.days.length, 365);
  assert.equal(week([]).headline, "Nothing shared in the last 7 days yet.");
  assert.equal(week([turn("2026-12-05", [{}]), turn("2026-12-06", [{}])]).overview.conversations, 1);
});

test("conversations are counted once however many turns they have, also across days", () => {
  const view = week([
    turn("2026-12-10", [{}], { conversationId: "one" }),
    turn("2026-12-11", [{}], { conversationId: "one" }),
    turn("2026-12-11", [{}], { conversationId: "two" }),
  ]);
  assert.equal(view.overview.conversations, 2);
  assert.equal(view.overview.activeDays, 2);
  assert.equal(view.overview.days.find((day) => day.date === "2026-12-11")?.talks, 2);
  assert.equal(section(view, "personal_conversation")?.sessions, 2);
  assert.equal(view.headline, "You had 2 conversations and shared 3 recordings on 2 days in the last 7 days.");
});

test("a day's parts add up to the day, with overlapping time in one part only", () => {
  const view = week([
    turn(today, [{ kind: "general_question", startMs: 0, endMs: 20_000 }, { kind: "instrument_practice", startMs: 10_000, endMs: 60_000 }]),
    turn(today, []),
  ]);
  const day = view.overview.days.at(-1)!;
  assert.deepEqual(day.parts, [{ kind: "instrument_practice", seconds: 50 }, { kind: "general_question", seconds: 10 }, { kind: "other", seconds: 60 }]);
  assert.equal(day.seconds, 120);
});

test("the period before has as many days as this one so far", () => {
  assert.deepEqual(daysBefore(today, "week"), { starts: "2026-11-29", ends: "2026-12-05" });
  assert.deepEqual(daysBefore(today, "month"), { starts: "2026-11-01", ends: "2026-11-12" });
  assert.deepEqual(daysBefore("2026-03-31", "month"), { starts: "2026-02-01", ends: "2026-02-28" });
  assert.deepEqual(daysBefore(today, "year"), { starts: "2025-01-01", ends: "2025-12-12" });
  const view = week([turn("2026-12-01", [{}]), turn("2026-11-20", [{}]), turn(today, [{}]), turn(today, [{}])]);
  assert.equal(view.overview.conversations, 2);
  assert.deepEqual(view.overview.before, { conversations: 1, recordings: 1, seconds: 60, activeDays: 1 });
  assert.equal(week([turn(today, [{}])]).overview.before, null);
});

test("something no list has gets its own section, under its own name and without invented numbers", () => {
  const beatbox = { kind: "other" as const, label: "Beatboxing", measured: { tempo: 90, speaking_pace: 120 } };
  const goal = { id: "g", content: "Learn the throat bass", kind: "other" as const, status: "active" as const, createdAt: "", turnId: null as string | null, doneDay: null };
  const first = turn("2026-12-10", [beatbox]);
  const view = week([first, turn(today, [{ ...beatbox, label: "beatboxing" }]), turn(today, [{ kind: "other", label: "Whittling" }]), turn(today, [{ kind: "other" }])], [{ ...goal, turnId: first.id }]);
  assert.deepEqual(view.sections.map((item) => [item.title, item.sessions]).sort(), [["Everything else", 1], ["Whittling", 1], ["beatboxing", 2]]);
  const mine = view.sections.find((item) => item.sessions === 2);
  assert.equal(stat(mine, "Tempo"), undefined);
  assert.equal(stat(mine, "Speaking pace"), undefined);
  assert.deepEqual(view.sections.filter((item) => widgets(item, "goals").length > 0).map((item) => item.title), ["beatboxing"]);
  // With a kind that fits, the name shows on the talk and the measurements stay together.
  assert.equal(section(week([turn(today, [{ kind: "speaking_practice", label: "Stand-up comedy", measured: { speaking_pace: 150 } }])]), "speaking_practice")?.title, "Speaking practice");
});

test("only audio and video are recordings", () => {
  const media = [
    { id: "x", kind: "audio" as const, seconds: 10 },
    { id: "y", kind: "video" as const, seconds: 20 },
    { id: "z", kind: "image" as const, seconds: 0 },
  ];
  const { overview } = week([turn(today, [], { media }), turn(today, [{}], { media: [] })]);
  assert.equal(overview.recordings, 2);
  assert.equal(overview.seconds, 30);
});

test("overlapping parts are counted once, and never past the end of the recording", () => {
  const view = week([
    turn(today, [
      { kind: "singing", startMs: 0, endMs: 30_000 },
      { kind: "singing", startMs: 20_000, endMs: 40_000 },
      { kind: "personal_conversation", startMs: 35_000, endMs: 90_000 },
    ]),
  ]);
  assert.equal(section(view, "singing")?.seconds, 40);
  assert.equal(section(view, "personal_conversation")?.seconds, 25);
  assert.equal(view.overview.seconds, 60);
  assert.equal(view.overview.recordings, 1);
});

test("what was left out counts nowhere", () => {
  const view = week([
    turn(today, [{ kind: "singing", excluded: true, measured: { tempo: 90 } }], { topics: ["Songs"] }),
    turn(today, [{ kind: "cooking" }, { kind: "singing", excluded: true }]),
  ]);
  assert.deepEqual(view.sections.map((item) => item.kind), ["cooking"]);
  assert.equal(view.overview.conversations, 1);
  assert.equal(view.overview.recordings, 1);
});

test("sections follow what someone does", () => {
  const talks = week([turn(today, [{}]), turn(today, [{ kind: "general_question", mediaId: null }])]);
  assert.deepEqual(talks.sections.map((item) => item.kind).sort(), ["general_question", "personal_conversation"]);
  // Asking about the piano, or sending a photo of it, is not playing it.
  const asked = turn(today, [{ kind: "instrument_practice" }], { media: [{ id: "photo", kind: "image", seconds: 0 }] });
  assert.equal(week([asked, turn(today, [{ kind: "singing", mediaId: null }])]).sections.length, 0);
});

test("practice counts days, not recordings", () => {
  const view = week([playing("2026-12-10", {}), playing("2026-12-10", {}), playing("2026-12-12", {})]);
  assert.equal(stat(section(view, "instrument_practice"), "Days practiced"), "2");
  assert.equal(view.headline, "You practiced on 2 days in the last 7 days, most often Clair de Lune.");
});

test("speaking pace is all the words over all the time", () => {
  const view = week([
    turn("2026-12-10", [{ measured: { speaking_pace: 100 }, startMs: 0, endMs: 600_000 }], { seconds: 600 }),
    turn("2026-12-11", [{ measured: { speaking_pace: 200 }, startMs: 0, endMs: 60_000 }]),
  ]);
  // (1000 + 200) words in 11 minutes. A plain mean would say 150.
  assert.equal(stat(section(view, "personal_conversation"), "Speaking pace"), "109 words a minute");
});

test("pace without pauses is weighted by time speaking", () => {
  const view = week([
    turn("2026-12-10", [{ measured: { articulation_rate: 120, speech_seconds: 90 } }]),
    turn("2026-12-11", [{ measured: { articulation_rate: 160, speech_seconds: 30 } }]),
  ]);
  assert.equal(stat(section(view, "personal_conversation"), "Pace without pauses"), "130 words a minute");
});

test("totals from overlapping parts are not added twice", () => {
  const view = week([
    turn(today, [
      { measured: { speech_seconds: 40 }, startMs: 0, endMs: 50_000 },
      { measured: { speech_seconds: 20 }, startMs: 10_000, endMs: 40_000 },
    ]),
  ]);
  assert.equal(stat(section(view, "personal_conversation"), "Time speaking"), "40.0 s");
});

test("unreliable numbers are never used, and estimates say so", () => {
  const bad = section(week([playing("2026-12-10", { tempo: 60 }, { quality: "unreliable" }), playing(today, { tempo: 70 }, { quality: "estimated" })]), "instrument_practice");
  assert.equal(stat(bad, "Tempo"), "About 70 BPM");
  assert.equal(widgets(bad, "compare").length, 0);
});

test("one recording shows its numbers, two of the same piece are compared, enough make a trend", () => {
  const needed = METRICS.tempo.minimumSamples;
  const after = (amount: number) =>
    section(buildPatterns({ turns: Array.from({ length: amount }, (_, at) => playing(addDays("2026-12-01", at), { tempo: 50 + at })), goals: [] }, today, "month"), "instrument_practice");
  assert.equal(stat(after(1), "Tempo"), "50 BPM");
  assert.equal(widgets(after(1), "compare").length, 0);
  assert.deepEqual(widgets(after(2), "compare")[0].comparison.rows, [{ metric: "tempo", label: "Tempo", unit: "BPM", first: 50, latest: 51 }]);
  assert.equal(widgets(after(needed - 1), "trend").length, 0);
  const trend = widgets(after(needed), "trend")[0];
  assert.equal(trend.points.length, needed);
  assert.equal(trend.basis, "Clair de Lune");
});

test("trends show what changed, not the notes the piece always has", () => {
  const turns = Array.from({ length: 6 }, (_, at) => playing(addDays("2026-12-01", at), { lowest_note: 60, highest_note: 80, note_count: 20 + at, tempo: 84 + at }));
  const labels = widgets(section(buildPatterns({ turns, goals: [] }, today, "month"), "instrument_practice"), "trend").map((item) => item.label);
  assert.deepEqual(labels, ["Tempo", "Number of notes"]);
});

test("several parts of one recording are still one recording", () => {
  const parts = Array.from({ length: 8 }, (_, at): Part => ({
    kind: "instrument_practice", target: piece, startMs: at * 5000, endMs: (at + 1) * 5000, measured: { tempo: 50 + at },
  }));
  const one = section(week([turn(today, parts)]), "instrument_practice");
  assert.equal(widgets(one, "trend").length + widgets(one, "compare").length, 0);
});

test("different pieces are shown separately", () => {
  const view = section(week([playing("2026-12-10", { tempo: 60 }), playing(today, { tempo: 90 }, { target: { id: "t2", name: "Gymnopédie", referenceMediaId: null } })]), "instrument_practice");
  assert.equal(widgets(view, "compare").length, 0);
  assert.equal(stat(view, "Tempo"), undefined);
  assert.equal(stat(view, "Tempo, Clair de Lune"), "60 BPM");
  assert.equal(stat(view, "Tempo, Gymnopédie"), "90 BPM");
});

test("what may be compared", () => {
  const pair = (one: Part, two: Part = one) => compare(turn("2026-12-10", [{ measured: { speaking_pace: 120, tempo: 80 }, ...one }]), turn(today, [{ measured: { speaking_pace: 130, tempo: 90 }, ...two }]));
  assert.equal(pair({ kind: "speaking_practice" }), null);
  assert.equal(pair({ kind: "interview_practice", project: { id: "p", name: "Job" } }), null);
  assert.equal(pair({ kind: "speaking_practice", target: piece })?.rows.length, 1);
  assert.equal(pair({ kind: "speaking_practice", target: piece }, { kind: "interview_practice", target: piece }), null);
  assert.equal(pair({ kind: "language_learning", language: "es" }, { kind: "language_learning", language: "fr" }), null);
  assert.equal(pair({ kind: "language_learning", language: "es" }, { kind: "language_learning", language: "Spanish" })?.basis, "Spanish");
  assert.equal(pair({ kind: "language_learning", target: piece, language: "es" }, { kind: "language_learning", target: piece, language: "fr" }), null);
  assert.equal(pair({ kind: "language_learning", target: piece }), null);
  assert.equal(pair({}), null);
  // Sharing a project does not make two pieces the same piece.
  assert.equal(pair({ kind: "music_creation", project: { id: "p", name: "Album" } }), null);
  assert.equal(pair({ kind: "personal_conversation", project: { id: "p", name: "Move" } })?.basis, "Move");
  assert.equal(pair({ kind: "singing", target: piece, excluded: true }), null);
});

test("a comparison runs from older to newer whichever way round it is asked", () => {
  const [older, newer] = [playing("2026-12-01", { tempo: 60 }), playing("2026-12-10", { tempo: 70 })];
  assert.equal(compare(newer, older)?.first.turnId, older.id);
  assert.equal(compare(older, older), null);
  assert.deepEqual(comparableTurns(newer, [newer, older]).map((item) => item.turnId), [older.id]);
});

test("numbers against an older reference are not used", () => {
  const target = { ...piece, referenceMediaId: "new" };
  const against = (referenceId: string) => playing(today, { note_accuracy: 90 }, { target, referenceId });
  assert.equal(stat(section(week([against("old")]), "instrument_practice"), "Notes matching your reference"), undefined);
  assert.equal(stat(section(week([against("new")]), "instrument_practice"), "Notes matching your reference"), "90%");
});

test("numbers from before a correction are not used", () => {
  const view = section(week([turn(today, [{ kind: "cooking", measured: { tempo: 90, speaking_pace: 100 } }])]), "cooking");
  assert.deepEqual(widgets(view, "stats")[0].items.map((item) => item.label), ["Time", "Day", "In all"]);
});

test("languages are not mixed", () => {
  const view = section(week([
    turn("2026-12-10", [{ kind: "language_learning", language: "es", measured: { speaking_pace: 80 } }]),
    turn("2026-12-11", [{ kind: "language_learning", language: "fr", measured: { speaking_pace: 120 } }]),
  ]), "language_learning");
  assert.equal(stat(view, "Speaking pace, Spanish"), "80 words a minute");
  assert.equal(stat(view, "Speaking pace, French"), "120 words a minute");
  assert.equal(stat(view, "Speaking pace"), undefined);
});

test("topics need two turns and ignore capitals and repeats", () => {
  const view = section(week([turn(today, [{}], { topics: ["Work", "work", "Maya"] }), turn(today, [{}], { topics: ["WORK"] })]), "personal_conversation");
  assert.deepEqual(widgets(view, "topics")[0].items, [{ name: "Work", count: 2 }]);
});

test("moments, sources, projects and goals sit where they belong, once", () => {
  const painting = { id: "p", name: "Harbor" };
  const shared = turn("2026-12-10", [
    { kind: "singing", startMs: 0, endMs: 30_000 },
    { kind: "creative_project", project: painting, startMs: 30_000, endMs: 60_000 },
  ]);
  shared.moments = [{ id: "mo", turnId: shared.id, mediaId: shared.media[0].id, startMs: 45_000, endMs: null, note: "", createdAt: shared.at }];
  shared.sources = [
    { id: "s1", url: "u", title: "t", publisher: "", excerpt: null, saved: true },
    { id: "s2", url: "u", title: "t", publisher: "", excerpt: null, saved: false },
  ];
  const goal = (id: string, rest: Partial<HistoryGoal>): HistoryGoal => ({ id, content: id, kind: null, status: "suggested", createdAt: shared.at, turnId: null, doneDay: null, ...rest });
  const view = week([shared], [
    goal("sing", { kind: "singing", status: "active" }),
    goal("cook", { kind: "cooking" }),
    goal("finished", { kind: "singing", status: "done", doneDay: "2026-11-01" }),
    goal("any", {}),
  ]);
  const ids = (type: "moments" | "sources" | "projects" | "goals", kind: string) => widgets(section(view, kind), type).flatMap((item) => item.items.map((one) => one.id));
  assert.deepEqual(ids("moments", "creative_project"), ["mo"]);
  assert.deepEqual(ids("moments", "singing"), []);
  assert.deepEqual(ids("sources", "singing"), ["s1"]);
  assert.deepEqual(widgets(section(view, "creative_project"), "projects")[0].items, [{ ...painting, sessions: 1, seconds: 30, turnIds: [shared.id] }]);
  const goals = view.sections.flatMap((item) => widgets(item, "goals").flatMap((found) => found.items));
  assert.deepEqual(goals.map((item) => item.id).sort(), ["any", "sing"]);
  assert.equal(goals.find((item) => item.id === "any")?.status, "suggested");
  assert.ok(!("turnId" in goals[0]));
});

test("a period shows the latest sessions, one activity shows them all", () => {
  const turns = Array.from({ length: 25 }, () => playing(today, {}));
  assert.equal(widgets(section(week(turns), "instrument_practice"), "sessions")[0].items.length, 10);
  assert.equal(widgets(buildSections({ turns, goals: [] }, Infinity)[0], "sessions")[0].items.length, 25);
});

test("the same history gives the same page in any order, and the fingerprint notices changes", () => {
  const turns = Array.from({ length: 6 }, (_, at) => playing(addDays(today, -at), { tempo: 60 + at, timing_evenness: 10 }));
  const view = week(turns);
  assert.deepEqual(week([...turns].reverse()), view);
  assert.equal(fingerprint({ ...view, reflection: { text: "x", turnIds: [] } }), fingerprint(view));
  assert.notEqual(fingerprint(week(turns.slice(1))), fingerprint(view));
  const input = reflectionInput(view);
  assert.deepEqual(new Set(input.turnIds), new Set(turns.map((item) => item.id)));
});

test("nothing on the page claims a feeling or an improvement", () => {
  const words = /mood|happi|happy|lightness|wellness|better|worse|improv|progress|score|great|well done/i;
  for (const period of ["week", "month", "year"] as const) assert.doesNotMatch(JSON.stringify(samplePatterns(today, period)), words);
  assert.doesNotMatch(JSON.stringify(Object.values(METRICS).map(({ label, about, method }) => [label, about, method])), words);
});

test("the example is marked and full on any day, even the first of the year", () => {
  for (const day of [today, "2026-01-01", "2026-03-01", "2028-02-29"]) {
    for (const period of ["week", "month", "year"] as const) {
      const view = samplePatterns(day, period);
      assert.equal(view.sample, true);
      assert.deepEqual(view.sections.map((item) => item.kind), ["instrument_practice", "personal_conversation", "creative_project"]);
      assert.equal(view.overview.recordings, 9);
      assert.ok(widgets(view.sections[0], "trend").length > 0);
      assert.ok(view.sections.every((item) => widgets(item, "sessions")[0].items.every((one) => one.at.slice(0, 10) <= day && one.at.slice(0, 10) >= view.starts)));
    }
  }
});

test("durations read naturally", () => {
  assert.deepEqual([42, 59.7, 840, 3600, 3599, 7500].map(duration), ["42 s", "1 min", "14 min", "1 h", "1 h", "2 h 5 min"]);
});
