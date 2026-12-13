import type { ActivityKind } from "./activities.ts";
import { addDays } from "./dates.ts";
import { METRICS } from "./metrics.ts";
import { buildPatterns, periodDays, type HistoryActivity, type HistoryTurn } from "./patterns.ts";
import type { MediaKind, PatternsView, Period } from "./types.ts";

type Example = {
  ago: number;
  kind: ActivityKind;
  title: string;
  seconds: number;
  media?: MediaKind;
  topics?: string[];
  measured?: Record<string, number>;
  note?: string;
};

const PIECE = { id: "sample-piece", name: "Clair de Lune", referenceMediaId: null };
const PAINTING = { id: "sample-project", name: "Harbor painting" };

const EXAMPLES: Example[] = [
  { ago: 6, kind: "instrument_practice", title: "Clair de Lune, first page", seconds: 312, measured: { tempo: 52, timing_evenness: 19 } },
  { ago: 6, kind: "personal_conversation", title: "Plans for the weekend", seconds: 145, topics: ["Weekend", "Maya"] },
  { ago: 5, kind: "creative_project", title: "Sketching the harbor", seconds: 0, media: "image" },
  { ago: 4, kind: "instrument_practice", title: "Clair de Lune, slowly", seconds: 405, measured: { tempo: 48, timing_evenness: 16 } },
  { ago: 4, kind: "personal_conversation", title: "A call with Maya", seconds: 210, topics: ["Maya", "Work"] },
  { ago: 3, kind: "instrument_practice", title: "Clair de Lune, middle section", seconds: 380, measured: { tempo: 54, timing_evenness: 15 } },
  { ago: 2, kind: "creative_project", title: "First layer of color", seconds: 265, media: "video" },
  { ago: 1, kind: "instrument_practice", title: "Clair de Lune, both pages", seconds: 450, measured: { tempo: 56, timing_evenness: 13 }, note: "The quiet part" },
  { ago: 1, kind: "personal_conversation", title: "The new job starts", seconds: 180, topics: ["Work"] },
  { ago: 0, kind: "instrument_practice", title: "Clair de Lune, start to end", seconds: 490, measured: { tempo: 58, timing_evenness: 12 } },
];

function exampleTurn(example: Example, index: number, day: string): HistoryTurn {
  const id = `sample-${index + 1}`;
  const mediaId = `${id}-media`;
  const at = `${day}T10:${String(index * 5).padStart(2, "0")}:00.000Z`;
  const activity: HistoryActivity = {
    id: `${id}-activity`,
    kind: example.kind,
    label: null,
    title: example.title,
    language: null,
    mediaId,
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
    topics: example.topics ?? [],
    media: [{ id: mediaId, kind: example.media ?? "audio", seconds: example.seconds }],
    activities: [activity],
    moments: example.note ? [{ id: `${id}-moment`, turnId: id, mediaId, startMs: 62_000, endMs: 81_000, note: example.note, createdAt: at }] : [],
    sources: [],
  };
}

/** A made-up person, counted by the same code as a real one. Shown until something has been shared. */
export function samplePatterns(today: string, period: Period): PatternsView {
  const { starts } = periodDays(today, period);
  const turns = EXAMPLES.map((example, index) => {
    const day = addDays(today, -example.ago);
    // Early in a month or year, the older ones move up to its first day.
    return exampleTurn(example, index, day < starts ? starts : day);
  });
  const goals = [
    {
      id: "sample-goal",
      content: "Play Clair de Lune from memory",
      kind: "instrument_practice" as const,
      status: "active" as const,
      createdAt: turns[0].at,
      turnId: turns[0].id,
      doneDay: null,
    },
  ];
  return { ...buildPatterns({ turns, goals }, today, period), sample: true };
}
