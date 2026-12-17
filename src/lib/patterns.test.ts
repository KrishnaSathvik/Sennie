import assert from "node:assert/strict";
import { test } from "node:test";
import { addDays } from "./dates.ts";
import { METRICS } from "./metrics.ts";
import {
  buildPatterns, buildSections, comparableTurns, compare, duration, nameKey, periodDays, united,
  type HistoryActivity, type HistoryGoal, type HistoryTurn,
} from "./patterns.ts";
import type { MadeRecord } from "./practice.ts";
import { samplePatterns } from "./sample.ts";
import type { PatternSection, Period, Quality, Widget } from "./types.ts";

const today = "2026-12-12";
const piece = { id: "t1", name: "Clair de Lune", referenceMediaId: null as string | null };
let made = 0;

type Part = Partial<Omit<HistoryActivity, "measurements">> & { measured?: Record<string, number>; quality?: Quality; referenceId?: string; method?: string };

function part(mediaId: string | null, { measured = {}, quality = "valid", referenceId, method = "", ...rest }: Part): HistoryActivity {
  return {
    id: `a${++made}`, kind: "personal_conversation", label: null, title: "", language: null, mediaId, startMs: null, endMs: null,
    project: null, target: null, excluded: false, ...rest,
    measurements: Object.entries(measured).map(([metric, value]) => ({
      metric, label: "", value, unit: "", method, quality, startMs: rest.startMs ?? 0, endMs: rest.endMs ?? 60_000, referenceId: referenceId ?? null,
    })),
  };
}

function turn(day: string, parts: Part[], rest: Partial<HistoryTurn> & { seconds?: number } = {}): HistoryTurn {
  const id = `turn${String(++made).padStart(4, "0")}`;
  const { seconds = 60, ...more } = rest;
  const media = more.media ?? [{ id: `m-${id}`, kind: "audio" as const, seconds }];
  return {
    id, conversationId: `c-${id}`, at: `${day}T10:00:00Z`, day, typed: false, call: null, apart: false, topics: [], moments: [], sources: [], ...more, media,
    activities: parts.map((item) => part(item.mediaId === undefined ? (media[0]?.id ?? null) : item.mediaId, item)),
  };
}

const look = (turns: HistoryTurn[], period: Period = "week", goals: HistoryGoal[] = [], things: MadeRecord[] = []) => buildPatterns({ turns, goals, made: things }, today, period);
const week = (turns: HistoryTurn[], goals: HistoryGoal[] = []) => look(turns, "week", goals);
/** Something said in a live call. */
const said = (day: string, conversationId: string, call: { id: string; seconds: number; day?: string }, rest: Partial<HistoryTurn> = {}) =>
  turn(day, [], { conversationId, media: [], call: { day, ...call }, ...rest });
const wrote = (day: string, parts: Part[], rest: Partial<HistoryTurn> = {}) => turn(day, parts, { media: [], typed: true, ...rest });
const section = (view: { sections: PatternSection[] }, kind: string) => view.sections.find((item) => item.kind === kind);
function widgets<T extends Widget["type"]>(from: PatternSection | undefined, type: T) {
  return (from?.widgets ?? []).filter((item): item is Widget & { type: T } => item.type === type);
}
const stat = (from: PatternSection | undefined, label: string) =>
  widgets(from, "stats").flatMap((item) => item.items).find((item) => item.label === label)?.value;
const playing = (day: string, measured: Record<string, number>, more: Part = {}) => turn(day, [{ kind: "instrument_practice", target: piece, measured, ...more }]);

test("periods are the last 7 days, the last 30 days and everything", () => {
  assert.deepEqual(periodDays(today, "week"), { starts: "2026-12-06", ends: today });
  assert.deepEqual(periodDays("2028-03-01", "month"), { starts: "2028-02-01", ends: "2028-03-01" });
  assert.deepEqual(periodDays(today, "all", "2025-05-05"), { starts: "2025-05-05", ends: today });
  const edge = [turn("2026-12-05", [{}]), turn("2026-12-06", [{}])];
  assert.equal(week(edge).counts.conversations, 1);
  assert.equal(look(edge, "all").counts.conversations, 2);
});

test("conversations are counted once however many turns they have, also across days", () => {
  const view = week([
    turn("2026-12-10", [{}], { conversationId: "one" }),
    turn("2026-12-11", [{}], { conversationId: "one" }),
    turn("2026-12-11", [{}], { conversationId: "two" }),
  ]);
  assert.deepEqual([view.counts.conversations, view.counts.activeDays], [2, 2]);
  assert.equal(view.chart.slots.find((slot) => slot.starts === "2026-12-11")?.counts.conversations, 2);
  assert.equal(section(view, "personal_conversation")?.sessions, 2);
});

test("someone new has an empty page, without rows of zeros", () => {
  const view = look([], "all");
  assert.equal(view.empty, true);
  assert.deepEqual([view.sections, view.made, view.calendar, view.lookingBack], [[], null, null, null]);
  assert.equal(view.sample, false);
});

test("a live call is one call with one length, however much was said in it", () => {
  const call = { id: "call", seconds: 137 };
  const view = week([said(today, "c", call), said(today, "c", call), said(today, "c", call)]);
  const { conversations, calls, liveSeconds, texts, audios, audioSeconds, practice } = view.counts;
  assert.deepEqual([conversations, calls, liveSeconds, texts, audios, audioSeconds, practice], [1, 1, 137, 0, 0, 0, 0]);
  assert.equal(section(view, "personal_conversation")?.summary, "1 conversation");
  assert.equal(widgets(section(view, "personal_conversation"), "sessions")[0].items.length, 1);
});

test("two calls in one conversation are two calls, and one without a known length adds none", () => {
  const { counts } = week([said(today, "c", { id: "a", seconds: 60 }), said(today, "c", { id: "b", seconds: 30 }), said(today, "d", { id: "old", seconds: 0 })]);
  assert.deepEqual([counts.conversations, counts.calls, counts.liveSeconds], [2, 3, 90]);
});

test("a call over midnight belongs to the day it began", () => {
  const call = { id: "late", seconds: 600, day: "2026-12-11" };
  const view = week([said("2026-12-11", "c", call), said(today, "c", call)]);
  assert.deepEqual([view.counts.calls, view.counts.liveSeconds, view.counts.activeDays], [1, 600, 2]);
  assert.deepEqual(view.chart.slots.slice(-2).map((slot) => slot.counts.liveSeconds), [600, 0]);
});

test("each way of using Sennie is counted as what it was, also inside one conversation", () => {
  const media = [
    { id: "x", kind: "audio" as const, seconds: 10 },
    { id: "y", kind: "video" as const, seconds: 20 },
    { id: "z", kind: "image" as const, seconds: 0 },
    { id: "w", kind: "image" as const, seconds: 0 },
  ];
  const { counts } = week([said(today, "c", { id: "a", seconds: 60 }), wrote(today, [{ mediaId: null }], { conversationId: "c" }), turn(today, [], { conversationId: "c", media })]);
  assert.deepEqual(counts, { activeDays: 1, conversations: 1, calls: 1, liveSeconds: 60, texts: 1, audios: 1, audioSeconds: 10, videos: 1, videoSeconds: 20, photos: 2, practice: 0, practiceSeconds: 0, practiceRough: false, made: 0 });
});

test("danger, and what is painful and was not put back, counts nowhere", () => {
  const view = look([said(today, "c", { id: "a", seconds: 60 }, { apart: true }), turn(today, [{ excluded: true }], { apart: true })], "all");
  assert.equal(view.empty, true);
  assert.equal(view.counts.liveSeconds + view.counts.audioSeconds + view.counts.conversations, 0);
});

test("several messages about one thing in one conversation are one session", () => {
  const view = week([playing(today, {}), playing(today, {})].map((item) => ({ ...item, conversationId: "c" })));
  assert.equal(view.counts.practice, 1);
  assert.equal(section(view, "instrument_practice")?.summary, "1 session, 2 min recorded");
  assert.equal(stat(section(view, "instrument_practice"), "Recordings"), "2");
});

test("practicing a language by writing or in a call counts, playing an instrument needs a recording", () => {
  const view = week([
    wrote(today, [{ kind: "language_learning", language: "es", mediaId: null }]),
    turn(today, [{ kind: "interview_practice", mediaId: null }], { media: [], call: { id: "a", day: today, seconds: 300 } }),
    wrote(today, [{ kind: "interview_practice", mediaId: null }]),
    wrote(today, [{ kind: "instrument_practice", mediaId: null }]),
  ]);
  assert.deepEqual(view.sections.map((item) => [item.title, item.sessions]).sort(), [["Interview practice", 1], ["Spanish practice", 1]]);
});

const thing = (root: string, day: string, more: Partial<MadeRecord> = {}): MadeRecord => ({
  root, version: 1, block: { type: "quiz", title: root, questions: [{ question: "", choices: ["", ""], answer: 0, why: "" }] }, state: { answers: [0] }, used: true, finished: true,
  turnId: "", conversationId: "c", day, usedDay: day, finishedDay: day, tries: [], ...more,
});

test("things made are counted once, whatever was changed, and stand with what they were made for", () => {
  const learning = wrote(today, [{ kind: "learning", mediaId: null }]);
  const view = look([learning, wrote(today, [{ kind: "cooking", mediaId: null }])], "week", [], [thing("a", today, { turnId: learning.id }), thing("a", today, { version: 2, turnId: learning.id }), thing("b", "2026-11-01")]);
  assert.deepEqual([view.counts.made, view.made?.made], [1, 1]);
  assert.deepEqual(section(view, "learning")?.made.map((item) => [item.title, item.status]), [["a", "1 of 1 right"]]);
  assert.deepEqual(section(view, "cooking")?.made, []);
});

test("the chart has days, then 7 days, then months, and every day is in one bar", () => {
  const spread = (days: number) => look([turn(addDays(today, -days), [{}]), turn(today, [{}])], "all").chart;
  for (const [days, unit] of [[10, "day"], [60, "week"], [400, "month"]] as const) {
    const chart = spread(days);
    assert.equal(chart.unit, unit);
    assert.equal(chart.slots.reduce((sum, slot) => sum + slot.counts.conversations, 0), 2, unit);
    chart.slots.slice(1).forEach((slot, index) => assert.equal(slot.starts, addDays(chart.slots[index].ends, 1)));
  }
});

test("the calendar waits for some weeks, and counts the same as the page", () => {
  const some = [0, 1, 2, 3].map((ago) => turn(addDays(today, -ago), [{}]));
  assert.equal(look(some, "month").calendar, null);
  const weeks = [...some, turn(addDays(today, -20), [{}]), turn(addDays(today, -200), [{}])];
  // Only beside bars longer than a day, so it never shows a day outside the period.
  assert.equal(look(weeks, "week").calendar, null);
  assert.equal(look(weeks, "month").calendar, null);
  assert.equal(look(weeks.slice(0, 5), "all").calendar, null);
  assert.equal(look(weeks, "all").calendar?.length, 5);
});

test("looking back says what came back, and no number that stands elsewhere", () => {
  const back = (turns: HistoryTurn[], period: Period = "week", things: MadeRecord[] = []) => look(turns, period, [], things).lookingBack?.join(" ") ?? null;
  const other = { id: "t2", name: "Gymnopédie", referenceMediaId: null };
  const days = (...ago: number[]) => ago.map((at) => playing(addDays(today, -at), {}));
  const maya = [turn(today, [{}], { topics: ["Maya"] }), turn(today, [{}], { topics: ["maya"] })];
  const harbor = { id: "p", name: "Harbor painting" };
  const painting = (...ago: number[]) => ago.map((at) => turn(addDays(today, -at), [{ kind: "creative_project", project: harbor }], { topics: ["harbor painting"] }));
  const spanish = (...ago: number[]) => ago.map((at) => turn(addDays(today, -at), [{ kind: "language_learning", language: "es" }]));
  assert.equal(back([...days(0, 1, 2), ...maya], "week", [thing("a", today), thing("b", today)]), "Clair de Lune was your main focus this week. Maya came up in more than one conversation.");
  assert.equal(back([...days(0, 1, 2, 4), ...spanish(0, 1), ...painting(0, 3)]), "Clair de Lune was your main focus this week. You also spent time on Spanish practice and Harbor painting.");
  assert.equal(back(days(0, 8, 16), "month"), "Clair de Lune was your main focus over the last 30 days.");
  assert.equal(back(days(0, 8, 16), "all"), "Clair de Lune has been your main focus.");
  assert.equal(back(painting(0, 3)), "Harbor painting was your main focus this week.");
  // Nothing is called the main focus while something else came up as often.
  assert.equal(back([...days(0, 1), ...painting(0, 1)]), "You spent time on Clair de Lune and Harbor painting this week.");
  assert.equal(back([...days(0, 1), ...spanish(0, 1, 2)]), "You spent time on Spanish practice and Clair de Lune this week.");
  // Without a name, only how it was spread says more than its card does.
  assert.equal(back([...days(0), playing(addDays(today, -1), {}, { target: other })]), null);
  assert.equal(back(spanish(0, 1, 2, 4)), "You made time for Spanish practice throughout the week.");
  assert.equal(back(spanish(0, 8, 16), "month"), "You made time for Spanish practice over several weeks.");
  // Something left for a while. Whatever it was before the period, only this is said of it.
  assert.equal(back(days(0, 30)), "You picked music practice up again after about 4 weeks.");
  assert.equal(back(days(0, 8)), null);
  assert.equal(back([...days(0, 1, 2), ...painting(0, 3), ...spanish(0, 30)]), "Clair de Lune was your main focus this week. You also picked Spanish practice up again after about 4 weeks, and spent time on Harbor painting.");
  for (const period of ["week", "month", "all"] as const) assert.ok(samplePatterns(today, period).lookingBack!.length <= 2);
  for (const period of ["week", "month", "all"] as const) assert.doesNotMatch((samplePatterns(today, period).lookingBack ?? []).join(" ").replace(/about \d+ weeks|last 30 days/g, ""), /\d/);
});

test("a period holds nothing from outside it", () => {
  const some = (from: number) => [from, from + 1].flatMap((ago) => {
    const day = addDays(today, -ago);
    return [playing(day, { tempo: 60 + ago }), turn(day, [{ kind: "language_learning", language: "es" }], { topics: ["Maya"] }), said(day, `c${ago}`, { id: `call${ago}`, seconds: 300 }), wrote(day, [{ kind: "cooking" }])];
  });
  for (const [period, length] of [["week", 7], ["month", 30]] as const) {
    const inside = some(length - 2);
    const without = (turns: HistoryTurn[], things: MadeRecord[]) => ({ ...look(turns, period, [], things), lookingBack: null });
    const things = [thing("in", addDays(today, 1 - length))];
    assert.deepEqual(without([...inside, ...some(length)], [...things, thing("out", addDays(today, -length))]), without(inside, things));
  }
});

test("calls, recordings and practice each have their own time", () => {
  const { counts } = week([
    playing(today, {}),
    // Recorded, but about the day. It is not practice.
    turn(today, [{ kind: "personal_conversation" }], { seconds: 100 }),
    turn(today, [{ kind: "creative_project" }], { media: [{ id: "film", kind: "video", seconds: 30 }] }),
    // Practiced in a call, with nothing recorded: a session, and no recorded time.
    turn(today, [{ kind: "interview_practice" }], { media: [], call: { id: "call", day: today, seconds: 400 } }),
  ]);
  assert.deepEqual([counts.practiceSeconds, counts.audioSeconds, counts.videoSeconds, counts.liveSeconds, counts.practice], [60, 160, 30, 400, 2]);
});

test("looking back is silent when nothing came back", () => {
  assert.equal(week([]).lookingBack, null);
  assert.equal(week([playing(today, {}), turn(today, [{}], { topics: ["Maya"] })]).lookingBack, null);
  // How often they called and what was made are said elsewhere.
  assert.equal(week([said(today, "c", { id: "a", seconds: 60 }), said(today, "d", { id: "b", seconds: 60 })]).lookingBack, null);
});

test("a recording is as long as its file, whatever Astra heard, and shared ones are estimates", () => {
  const whole = section(week([playing(today, {}, { startMs: 4000, endMs: 31_000 })]), "instrument_practice");
  assert.deepEqual([whole?.seconds, whole?.rough, stat(whole, "Recorded")], [60, false, "1 min"]);
  const view = week([turn(today, [{ kind: "singing", startMs: 0, endMs: 42_000 }, { kind: "personal_conversation", startMs: 42_000, endMs: 55_000 }])]);
  assert.deepEqual([section(view, "singing")?.rough, stat(section(view, "singing"), "Recorded"), view.counts.audioSeconds, view.counts.practiceSeconds, view.counts.practiceRough], [true, "About 42 s", 60, 42, true]);
  // What they left out is taken off.
  const out = week([turn(today, [{ kind: "singing", startMs: 0, endMs: 40_000 }, { kind: "cooking", startMs: 40_000, endMs: 60_000, excluded: true }])]);
  assert.equal(out.counts.audioSeconds, 40);
});

test("a project in several messages of one conversation came up once", () => {
  const harbor = { id: "p", name: "Harbor painting" };
  const turns = [1, 2, 3].map(() => turn(today, [{ kind: "creative_project", project: harbor }], { conversationId: "one" }));
  assert.equal(widgets(section(week(turns), "creative_project"), "projects")[0].items[0].sessions, 1);
});

test("names that differ only in how they are written are one thing", () => {
  assert.equal(nameKey("The Harbor-Painting"), nameKey("harbor painting"));
  for (const [a, b] of [["C major", "C# major"], ["Étude 1", "Étude 2"], ["Prelude", "Preludes"]]) assert.notEqual(nameKey(a), nameKey(b));
  const named = (day: string, id: string, name: string, tempo: number, referenceMediaId: string | null = null) => playing(day, { tempo, timing_deviation: 20 }, { target: { id, name, referenceMediaId }, referenceId: "old" });
  const turns = united([named("2026-12-10", "a", "Clair de Lune", 50), named("2026-12-11", "b", "Clair de lune.", 55, "new"), named(today, "c", "Clair-de-Lune", 60)]);
  const trends = widgets(section(week(turns), "instrument_practice"), "trend");
  // One piece with one trend. Numbers against a reference that is no longer the one are not mixed in.
  assert.deepEqual(trends.map((item) => [item.basis, item.label, item.points.length]), [["Clair de lune.", "Tempo", 3]]);
});

test("recordings measured in different ways are not compared", () => {
  const turns = [60, 61, 62].map((tempo, at) => playing(addDays("2026-12-08", at), { tempo }, { method: at === 0 ? "old" : "new" }));
  const found = section(week(turns), "instrument_practice");
  assert.equal(widgets(found, "trend").length, 0);
  assert.equal(widgets(found, "compare").length, 0);
});

test("something no list has gets its own section, under its own name and without invented numbers", () => {
  const beatbox = { kind: "other" as const, label: "Beatboxing", measured: { tempo: 90, speaking_pace: 120 } };
  const goal = { id: "g", content: "Learn the throat bass", kind: "other" as const, status: "active" as const, createdAt: "", turnId: null as string | null, doneDay: null };
  const first = turn("2026-12-10", [beatbox]);
  const view = week([first, turn(today, [{ ...beatbox, label: "beatboxing" }]), turn(today, [{ kind: "other", label: "Whittling" }]), turn(today, [{ kind: "other" }])], [{ ...goal, turnId: first.id }]);
  assert.deepEqual(view.sections.map((item) => [item.title, item.sessions]).sort(), [["Beatboxing", 2], ["Everything else", 1], ["Whittling", 1]]);
  const mine = view.sections.find((item) => item.sessions === 2);
  assert.equal(stat(mine, "Tempo"), undefined);
  assert.equal(stat(mine, "Speaking pace"), undefined);
  assert.deepEqual(view.sections.filter((item) => widgets(item, "goals").length > 0).map((item) => item.title), ["Beatboxing"]);
  // With a kind that fits, it keeps the name it was given, and the measurements stay together.
  assert.equal(section(week([turn(today, [{ kind: "speaking_practice", label: "Stand-up comedy", measured: { speaking_pace: 150 } }])]), "speaking_practice")?.title, "Stand-up comedy");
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
  assert.equal(view.counts.audioSeconds, 60);
  assert.equal(view.counts.audios, 1);
});

test("what was left out counts nowhere", () => {
  const view = week([
    turn(today, [{ kind: "singing", excluded: true, measured: { tempo: 90 } }], { topics: ["Songs"] }),
    turn(today, [{ kind: "cooking" }, { kind: "singing", excluded: true }]),
  ]);
  assert.deepEqual(view.sections.map((item) => item.kind), ["cooking"]);
  assert.equal(view.counts.conversations, 1);
  assert.equal(view.counts.audios, 1);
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
    section(buildPatterns({ turns: Array.from({ length: amount }, (_, at) => playing(addDays("2026-12-01", at), { tempo: 50 + at })), goals: [], made: [] }, today, "month"), "instrument_practice");
  assert.equal(stat(after(1), "Tempo"), "50 BPM");
  assert.equal(widgets(after(1), "compare").length, 0);
  assert.deepEqual(widgets(after(2), "compare")[0].comparison.rows, [{ metric: "tempo", label: "Tempo", unit: "BPM", first: 50, latest: 51, estimated: false }]);
  assert.equal(widgets(after(needed - 1), "trend").length, 0);
  const trend = widgets(after(needed), "trend")[0];
  assert.equal(trend.points.length, needed);
  assert.equal(trend.basis, "Clair de Lune");
});

test("trends show what changed, not the notes the piece always has", () => {
  const turns = Array.from({ length: 6 }, (_, at) => playing(addDays("2026-12-01", at), { lowest_note: 60, highest_note: 80, note_count: 20 + at, tempo: 84 + at }));
  const labels = widgets(section(buildPatterns({ turns, goals: [], made: [] }, today, "month"), "instrument_practice"), "trend").map((item) => item.label);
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
  assert.deepEqual(widgets(view, "stats")[0].items.map((item) => item.label), ["Conversation", "Day", "Recording", "Recorded"]);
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

test("topics need two conversations and ignore capitals and repeats", () => {
  const view = section(week([turn(today, [{}], { topics: ["Work", "work", "Maya"] }), turn(today, [{}], { topics: ["WORK"] })]), "personal_conversation");
  assert.deepEqual(widgets(view, "topics")[0].items, [{ name: "Work", count: 2 }]);
  const same = ["Street photos", "street photo", "The street-photos"].map((topic) => turn(today, [{}], { topics: [topic], conversationId: "one" }));
  assert.equal(widgets(section(week(same), "personal_conversation"), "topics").length, 0);
  same[2].conversationId = "two";
  assert.deepEqual(widgets(section(week(same), "personal_conversation"), "topics")[0].items, [{ name: "Street photos", count: 2 }]);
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
  assert.equal(widgets(buildSections({ turns, goals: [], made: [] }, today, today, true, Infinity)[0], "sessions")[0].items.length, 25);
});

test("the same history gives the same page in any order", () => {
  const turns = Array.from({ length: 6 }, (_, at) => playing(addDays(today, -at), { tempo: 60 + at, timing_evenness: 10 }));
  assert.deepEqual(week([...turns].reverse()), week(turns));
});

test("nothing on the page claims a feeling or an improvement", () => {
  const words = /mood|happi|happy|lightness|wellness|better|worse|improv|progress|score|great|well done/i;
  for (const period of ["week", "month", "all"] as const) assert.doesNotMatch(JSON.stringify(samplePatterns(today, period)), words);
  assert.doesNotMatch(JSON.stringify(Object.values(METRICS).map(({ label, about, method }) => [label, about, method])), words);
});

test("the example is marked and full on any day, even the first of the year", () => {
  for (const day of [today, "2026-01-01", "2026-03-01", "2028-02-29"]) {
    for (const period of ["week", "month", "all"] as const) {
      const view = samplePatterns(day, period);
      assert.equal(view.sample, true);
      assert.equal(view.sections[0].kind, "instrument_practice");
      for (const kind of ["language_learning", "personal_conversation", "creative_project", "learning"]) assert.ok(section(view, kind), kind);
      assert.ok(view.counts.liveSeconds > 0 && view.counts.audioSeconds > 0 && view.counts.made > 0 && view.lookingBack);
      assert.ok(widgets(view.sections[0], "trend").length > 0);
      assert.ok(view.sections.every((item) => widgets(item, "sessions")[0].items.every((one) => one.at.slice(0, 10) <= day && one.at.slice(0, 10) >= view.starts)));
    }
  }
});

test("durations read naturally", () => {
  assert.deepEqual([42, 59.7, 840, 3600, 3599, 7500].map(duration), ["42 s", "1 min", "14 min", "1 h", "1 h", "2 h 5 min"]);
});

test("how long a recording is never counts as a change", () => {
  const takes = [["2026-12-08", 20], ["2026-12-10", 40], [today, 60]].map(([day, length]) => playing(day as string, { activity_seconds: length as number }));
  const view = section(week(takes), "instrument_practice");
  assert.equal(widgets(view, "trend").length + widgets(view, "compare").length, 0);
  assert.equal(stat(view, "Recorded"), "3 min"); // It is still there as what it is.
  assert.equal(compare(takes[0], takes[2]), null);
  const spoken = ["2026-12-08", "2026-12-10", today].map((day, at) => turn(day, [{ kind: "speaking_practice", target: piece, measured: { speech_seconds: 20 + at, median_pause: 1 + at } }]));
  assert.deepEqual(widgets(section(week(spoken), "speaking_practice"), "trend").map((item) => item.label), ["Typical pause"]);
});

test("takes of one day are tries, and only another day makes a change", () => {
  const takes = [60, 70, 80].map((tempo, at) => ({ ...playing(today, { tempo }), conversationId: "one", at: `${today}T10:0${at}:00Z` }));
  const alone = section(week(takes), "instrument_practice");
  assert.equal(widgets(alone, "trend").length + widgets(alone, "compare").length, 0);
  const before = section(week([playing("2026-12-10", { tempo: 50 }), ...takes]), "instrument_practice");
  assert.deepEqual(widgets(before, "compare")[0].comparison.rows.map(({ first, latest }) => [first, latest]), [[50, 80]]);
  assert.ok(compare(takes[0], takes[2])); // Asked for, two takes can still be set side by side.
});

test("a made exercise stands with the music it was made for", () => {
  const block = (type: string) => ({ type, title: type, tracks: [], notes: [], shapes: [], questions: [] }) as unknown as MadeRecord["block"];
  const thing = (from: HistoryTurn, type = "music"): MadeRecord => ({ root: `r${from.id}${type}`, version: 1, block: block(type), state: {}, used: false, finished: false, turnId: from.id, conversationId: from.conversationId, day: from.day, usedDay: null, finishedDay: null, tries: [] });
  const here = { conversationId: "guitar" };
  const at = (minute: number) => ({ ...here, at: `${today}T10:${minute}:00Z` });
  const cook = wrote(today, [{ kind: "cooking" }], at(10));
  const play = turn(today, [{ kind: "instrument_practice" }], at(20));
  const bare = wrote(today, [{ kind: "other" }], at(30)); // Astra named nothing.
  const asked = wrote(today, [{ kind: "instrument_practice" }], at(40)); // Named, but nothing was played.
  const view = look([cook, play, bare, asked], "week", [], [thing(bare), thing(asked), thing(cook, "recipe")]);
  assert.equal(section(view, "instrument_practice")?.made.length, 2);
  assert.equal(section(view, "other"), undefined); // The talk is known by what it was about.
  assert.equal(view.counts.conversations, 1);
  assert.deepEqual(section(view, "cooking")?.made.map((item) => item.title), ["recipe"]);
  // Nothing musical before it: it is not put under something else.
  const first = look([cook, bare], "week", [], [thing(bare)]);
  assert.equal(section(first, "cooking")?.made.length, 0);
  assert.equal(first.made?.items.length, 1); // It still stands under Things you've made.
  assert.equal(section(look([bare], "week", [], [thing(bare)]), "other")?.made.length, 1);
});
