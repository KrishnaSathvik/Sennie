import type { ActivityKind } from "./activities.ts";
import { addDays } from "./dates.ts";
import { METRICS } from "./metrics.ts";
import { buildPatterns, type HistoryActivity, type HistoryTurn } from "./patterns.ts";
import type { MadeRecord } from "./practice.ts";
import type { MediaKind, Memory, PatternsView, Period } from "./types.ts";

type Example = {
  ago: number;
  kind: ActivityKind;
  title: string;
  /** How long the recording was, or the live call when there is none. */
  seconds: number;
  by?: MediaKind | "live" | "text";
  topics?: string[];
  measured?: Record<string, number>;
  note?: string;
};

const PIECE = { id: "sample-piece", name: "Clair de Lune", referenceMediaId: null };
const PAINTING = { id: "sample-project", name: "Harbor painting" };

const played = (ago: number, title: string, seconds: number, tempo: number, timing_evenness: number, note?: string): Example => ({ ago, kind: "instrument_practice", title, seconds, measured: { tempo, timing_evenness }, note });
const spoke = (ago: number, title: string, seconds: number, speaking_pace: number): Example => ({ ago, kind: "language_learning", title, seconds, measured: { speaking_pace } });
const talked = (ago: number, title: string, seconds: number, topics: string[]): Example => ({ ago, kind: "personal_conversation", title, seconds, by: "live", topics });

const EXAMPLES: Example[] = [
  played(68, "Clair de Lune, the first four bars", 190, 40, 27),
  talked(66, "A quiet Sunday", 320, ["Weekend"]),
  played(61, "Clair de Lune, first page", 240, 42, 25),
  { ago: 55, kind: "creative_project", title: "Ideas for the harbor painting", seconds: 0, by: "image" },
  spoke(51, "Ordering coffee in Spanish", 95, 78),
  played(47, "Clair de Lune, first page", 260, 45, 24),
  talked(45, "The job interview", 540, ["Work"]),
  spoke(40, "Talking about the weather", 110, 81),
  played(37, "Clair de Lune, left hand", 280, 44, 22),
  played(33, "Clair de Lune, first page", 300, 48, 21),
  talked(31, "Maya’s birthday", 410, ["Maya"]),
  played(26, "Clair de Lune, first page", 310, 50, 20),
  { ago: 24, kind: "cooking", title: "Soup from what was left", seconds: 0, by: "text" },
  spoke(22, "Asking for directions", 130, 84),
  talked(19, "A long walk by the water", 380, ["Weekend"]),
  played(16, "Clair de Lune, middle section", 340, 49, 20),
  { ago: 13, kind: "creative_project", title: "The first sketch", seconds: 0, by: "image" },
  spoke(11, "A phone call in Spanish", 150, 88),
  played(9, "Clair de Lune, middle section", 355, 52, 19),
  talked(6, "Plans for the weekend", 462, ["Weekend", "Maya"]),
  played(6, "Clair de Lune, slowly", 312, 50, 19),
  { ago: 5, kind: "creative_project", title: "Sketching the harbor", seconds: 0, by: "image" },
  spoke(4, "Talking about last week", 160, 86),
  played(4, "Clair de Lune, middle section", 405, 53, 16),
  played(3, "Clair de Lune, with the pedal", 380, 54, 15),
  talked(2, "A call with Maya", 1104, ["Maya", "Work"]),
  { ago: 2, kind: "creative_project", title: "First layer of color", seconds: 265, by: "video" },
  played(1, "Clair de Lune, both pages", 450, 56, 13, "The quiet part"),
  { ago: 1, kind: "learning", title: "Why the tides turn", seconds: 0, by: "text", topics: ["Work"] },
  spoke(0, "Telling a story in Spanish", 175, 91),
  talked(0, "The new job starts", 780, ["Work"]),
  played(0, "Clair de Lune, start to end", 490, 58, 12),
];

const quiz = (title: string, right: number): Pick<MadeRecord, "block" | "state"> => ({
  block: { type: "quiz", title, questions: Array.from({ length: 5 }, () => ({ question: "", choices: ["", ""], answer: 0, why: "" })) },
  state: { answers: Array.from({ length: 5 }, (_, index) => (index < right ? 0 : 1)) },
});
/** What Sennie made, and for which of the examples above. */
const MADE: ({ title: string } & Pick<MadeRecord, "block" | "state">)[] = [
  { title: "Soup from what was left", block: { type: "recipe", title: "Lentil and lemon soup", serves: 2, ingredients: [], steps: [] }, state: {} },
  { title: "A phone call in Spanish", ...quiz("Words for a phone call", 3) },
  { title: "Talking about last week", ...quiz("The past tense", 4) },
  { title: "First layer of color", block: { type: "checklist", title: "Before the second layer", items: ["Let it dry", "Mix the grey", "Mask the mast"] }, state: {} },
  { title: "Why the tides turn", ...quiz("Moon and tides", 5) },
];

/** What Sennie might remember about the person in this example. */
export const SAMPLE_MEMORIES: Memory[] = (
  [
    ["ongoing_activity", "Learning Clair de Lune on the piano, hands together since last week"],
    ["person", "Maya is a close friend. They talk most weeks"],
    ["plan", "Starts a new job on Monday and is a little nervous about it"],
    ["preference", "Likes short answers, and one thing to work on at a time"],
    ["ongoing_activity", "Painting a harbor scene in watercolor"],
    ["fact", "Practices in the evening, after dinner"],
  ] as const
).map(([kind, content], index) => ({ id: `sample-memory-${index + 1}`, kind, content, enabled: index !== 5, createdAt: "2026-01-01T10:00:00.000Z", turnId: null }));

function exampleTurn(example: Example, index: number, day: string): HistoryTurn {
  const id = `sample-${index + 1}`;
  const { by = "audio" } = example;
  const shared = by === "live" || by === "text" ? null : { id: `${id}-media`, kind: by, seconds: example.seconds };
  const at = `${day}T10:${String(index).padStart(2, "0")}:00.000Z`;
  const activity: HistoryActivity = {
    id: `${id}-activity`,
    kind: example.kind,
    label: null,
    title: example.title,
    language: example.kind === "language_learning" ? "es" : null,
    mediaId: shared?.id ?? null,
    startMs: null,
    endMs: null,
    project: example.kind === "creative_project" ? PAINTING : null,
    target: example.kind === "instrument_practice" ? PIECE : null,
    excluded: false,
    measurements: Object.entries(example.measured ?? {}).map(([metric, value]) => ({
      metric,
      label: METRICS[metric].label,
      value,
      unit: METRICS[metric].unit,
      startMs: 0,
      endMs: example.seconds * 1000,
      method: METRICS[metric].method,
      quality: "estimated",
      referenceId: null,
    })),
  };
  return {
    id,
    conversationId: `${id}-talk`,
    at,
    day,
    typed: by === "text" || by === "image",
    call: by === "live" ? { id: `${id}-call`, day, seconds: example.seconds } : null,
    apart: false,
    topics: example.topics ?? [],
    media: shared ? [shared] : [],
    activities: [activity],
    moments: example.note ? [{ id: `${id}-moment`, turnId: id, mediaId: `${id}-media`, startMs: 62_000, endMs: 81_000, note: example.note, createdAt: at }] : [],
    sources: [],
  };
}

/** A made-up person, counted by the same code as a real one. Only ever shown as an example. */
export function samplePatterns(today: string, period: Period): PatternsView {
  const turns = EXAMPLES.map((example, index) => exampleTurn(example, index, addDays(today, -example.ago)));
  const made = MADE.map(({ title, block, state }, index): MadeRecord => {
    const turn = turns[EXAMPLES.findIndex((example) => example.title === title)];
    const answered = block.type === "quiz";
    return { root: `sample-made-${index}`, version: 1, block, state, used: answered, finished: answered, turnId: turn.id, conversationId: turn.conversationId, day: turn.day, usedDay: answered ? turn.day : null, finishedDay: answered ? turn.day : null, tries: [] };
  });
  const goals = [
    { id: "sample-goal", content: "Play Clair de Lune from memory", kind: "instrument_practice" as const, status: "active" as const, createdAt: turns[0].at, turnId: turns[0].id, doneDay: null },
  ];
  return { ...buildPatterns({ turns, goals, made }, today, period), sample: true };
}
