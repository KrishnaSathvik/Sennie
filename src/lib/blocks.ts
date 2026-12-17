import { z } from "zod";
import { formula, readable } from "./formula.ts";
import { barsIn, STRINGS } from "./score.ts";

/**
 * What Sennie can put on the screen. Astra fills these in; it never sends markup or code that the app itself runs.
 * The shapes are what Astra is held to. `clean` then checks what a shape cannot, and is the only way in.
 */

export const INSTRUMENTS = ["piano", "electric_piano", "guitar", "bass", "strings", "flute", "synth", "drums"] as const;
export type Instrument = (typeof INSTRUMENTS)[number];

const words = z.string();
const number = z.number();

const music = z.object({
  type: z.literal("music"),
  title: words,
  about: words,
  from_recording: z.boolean(),
  tempo: number,
  beats: number,
  key: words,
  tracks: z.array(
    z.object({
      name: words,
      instrument: z.enum(INSTRUMENTS),
      hand: z.enum(["left", "right"]).nullable(),
      /** [pitch as a MIDI number, start in beats, length in beats, loudness 1 to 127] */
      notes: z.array(z.array(number)),
    }),
  ),
  chords: z.array(z.object({ beat: number, name: words })),
});
const tone = z.object({ type: z.literal("tone"), title: words, about: words, notes: z.array(number) });
const frets = z.object({
  type: z.literal("frets"),
  title: words,
  instrument: z.enum(["guitar", "bass", "ukulele"]),
  /** One number for each string, lowest first: the fret, 0 for open, null for not played. */
  shapes: z.array(z.object({ name: words, strings: z.array(number.nullable()) })),
});
const graph = z.object({
  type: z.literal("graph"),
  title: words,
  about: words,
  x: z.object({ label: words, min: number, max: number }),
  y_label: words,
  parameters: z.array(z.object({ name: words, label: words, unit: words, value: number, min: number, max: number, step: number })),
  lines: z.array(z.object({ label: words, formula: words })),
  results: z.array(z.object({ label: words, formula: words, unit: words })),
});
const quiz = z.object({
  type: z.literal("quiz"),
  title: words,
  questions: z.array(z.object({ question: words, choices: z.array(words), answer: number, why: words })),
});
const flashcards = z.object({ type: z.literal("flashcards"), title: words, language: words.nullable(), cards: z.array(z.object({ front: words, back: words })) });
const checklist = z.object({ type: z.literal("checklist"), title: words, items: z.array(words) });
const recipe = z.object({
  type: z.literal("recipe"),
  title: words,
  serves: number,
  ingredients: z.array(z.object({ amount: number.nullable(), unit: words, name: words })),
  steps: z.array(words),
});
const table = z.object({ type: z.literal("table"), title: words, columns: z.array(words), rows: z.array(z.array(words)) });
const chart = z.object({
  type: z.literal("chart"),
  title: words,
  kind: z.enum(["bars", "line"]),
  unit: words,
  points: z.array(z.object({ label: words, value: number })),
  /** Where the numbers come from, in plain words. */
  from: words,
});
const timeline = z.object({ type: z.literal("timeline"), title: words, items: z.array(z.object({ when: words, title: words, detail: words })) });
const diagram = z.object({
  type: z.literal("diagram"),
  title: words,
  boxes: z.array(z.object({ id: words, text: words })),
  arrows: z.array(z.object({ from: words, to: words, text: words })),
});
const marks = z.object({
  type: z.literal("marks"),
  title: words,
  /** Which attached photo, from 1. */
  photo: number,
  /** Where it is in the photo: 0 to 1 from the left and from the top. */
  points: z.array(z.object({ x: number, y: number, text: words })),
});
const picture = z.object({ type: z.literal("picture"), title: words, describe: words });
const custom = z.object({ type: z.literal("custom"), title: words, about: words, html: words });
const file = z.object({ type: z.literal("file"), title: words, name: words, task: words });

const SHAPES = [music, tone, frets, graph, quiz, flashcards, checklist, recipe, table, chart, timeline, diagram, marks, picture, custom, file] as const;
export const blockSchema = z.union(SHAPES);
export type Draft = z.infer<typeof blockSchema>;
export type BlockType = Draft["type"];
export const BLOCK_TYPES = SHAPES.map((shape) => shape.shape.type.value) as BlockType[];

export type Music = z.infer<typeof music>;
export type Tone = z.infer<typeof tone>;
export type Frets = z.infer<typeof frets>;
export type Graph = z.infer<typeof graph>;
export type Quiz = z.infer<typeof quiz>;
export type Flashcards = z.infer<typeof flashcards>;
export type Checklist = z.infer<typeof checklist>;
export type Recipe = z.infer<typeof recipe>;
export type Table = z.infer<typeof table>;
/** `checked` is ours: true only when every number was in what Astra was given. */
export type Chart = z.infer<typeof chart> & { checked: boolean };
export type Timeline = z.infer<typeof timeline>;
export type Diagram = z.infer<typeof diagram>;
/** `media` is the real photo, worked out by the server. */
export type Marks = z.infer<typeof marks> & { media: string };
export type Picture = z.infer<typeof picture>;
export type Custom = z.infer<typeof custom>;
export type File = z.infer<typeof file> & { mime?: string; bytes?: number };
export type Block = Music | Tone | Frets | Graph | Quiz | Flashcards | Checklist | Recipe | Table | Chart | Timeline | Diagram | Marks | Picture | Custom | File;

// How someone left it ---------------------------------------------------------

const spot = z.number().int().min(0).max(200);
/** Settings and progress. Everything is optional, small, and means nothing to the blocks that do not use it. */
export const stateSchema = z
  .object({
    tempo: z.number().min(20).max(300),
    muted: z.array(spot).max(8),
    /** First and last bar, counted from 0. */
    loop: z.tuple([z.number().int().min(0).max(400), z.number().int().min(0).max(400)]).nullable(),
    answers: z.array(spot.nullable()).max(20),
    known: z.array(spot).max(60),
    done: z.array(spot).max(60),
    serves: z.number().min(1).max(100),
    values: z.record(z.string().max(40), z.number()),
    /** What a custom one asked to keep. */
    data: z.string().max(2000),
  })
  .partial()
  .strict();
export type State = z.infer<typeof stateSchema>;

/** `right` is the part of the notes the app made out. It is kept, but never shown, because perfect takes do not reach 100 either. */
export type Try = { at: string; turnId: string | null; right: number; timingMs: number | null };

export type Creation = {
  id: string;
  turnId: string;
  block: Block;
  state: State;
  /** The first of its kind. Newer versions of the same thing share it, and so do all tries at it. */
  root: string;
  version: number;
  /** Set for pictures and files. Private talks carry the file itself, because nothing is stored. */
  file: boolean;
  data?: string;
  used: boolean;
  finished: boolean;
  tries: Try[];
};

// Checking --------------------------------------------------------------------

export type Given = {
  /** Ids of the photos they attached, in order. */
  photos: string[];
  /** Everything Astra was told, to see whether a chart's numbers were in it. */
  text: string;
};

class Unfit extends Error {}
const must = (good: boolean, why: string): void => {
  if (!good) throw new Unfit(why);
};
const text = (value: string, most: number, least = 1): string => {
  const whole = value.replace(/\s+/g, " ").trim();
  // Too long: end after a whole word, and show that there was more.
  const short = whole.length <= most ? whole : `${whole.slice(0, most - 1).replace(/\s+\S*$/, "")}…`;
  must(short.length >= least, "empty text");
  return short;
};
const within = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
const finite = (...values: number[]) => must(values.every(Number.isFinite), "bad number");
const some = <T>(items: T[], least: number, most: number): T[] => {
  must(items.length >= least, "too few items");
  return items.slice(0, most);
};

const MOST_NOTES = 700;
const MOST_BEATS = 320;
export const MOST_HTML = 60_000;

/** A block that is safe and makes sense, or the reason it is not. */
export function clean(draft: Draft, given: Given): { block: Block } | { problem: string } {
  try {
    return { block: fit(blockSchema.parse(draft), given) };
  } catch (error) {
    return { problem: error instanceof Unfit ? error.message : "wrong shape" };
  }
}

function fit(draft: Draft, given: Given): Block {
  const title = text(draft.title, 80);
  switch (draft.type) {
    case "music": {
      let room = MOST_NOTES;
      finite(draft.tempo, draft.beats);
      const tracks = some(draft.tracks, 1, 6).map((track) => {
        const notes = track.notes.flatMap((note) => {
          const [midi, start, length, loud = 80] = note;
          if (![midi, start, length, loud].every(Number.isFinite)) return [];
          if (midi < 21 || midi > 108 || start < 0 || start >= MOST_BEATS || length <= 0) return [];
          return [[Math.round(midi), start, within(length, 0.05, 32), Math.round(within(loud, 1, 127))]];
        });
        must(notes.length >= track.notes.length * 0.9, "notes that cannot be played");
        notes.sort((a, b) => a[1] - b[1] || a[0] - b[0]);
        const kept = notes.slice(0, room);
        room -= kept.length;
        return { ...track, name: text(track.name, 60), notes: kept };
      });
      const sounding = tracks.filter((track) => track.notes.length > 0);
      must(sounding.length > 0, "no notes");
      const chords = draft.chords
        .filter(({ beat, name }) => Number.isFinite(beat) && beat >= 0 && beat < MOST_BEATS && /^[A-G][#b]?[\w+#/()]{0,10}$/.test(name))
        .slice(0, 120)
        .sort((a, b) => a.beat - b.beat);
      return {
        ...draft, title, about: text(draft.about, 240, 0), chords, tracks: sounding,
        tempo: Math.round(within(draft.tempo, 30, 240)), beats: Math.round(within(draft.beats, 2, 12)),
        key: /^[A-G][#b]?m?$/.test(draft.key) ? draft.key : "C",
      };
    }
    case "tone": {
      const notes = [...new Set(some(draft.notes, 1, 12).map(Math.round))];
      must(notes.every((note) => note >= 28 && note <= 96), "notes nobody can sing or play");
      return { ...draft, title, about: text(draft.about, 240, 0), notes };
    }
    case "frets": {
      const count = STRINGS[draft.instrument].length;
      const shapes = some(draft.shapes, 1, 12).map((shape) => {
        must(shape.strings.length === count, "wrong number of strings");
        must(shape.strings.some((fret) => fret !== null), "nothing to play");
        must(shape.strings.every((fret) => fret === null || (Number.isInteger(fret) && fret >= 0 && fret <= 20)), "bad fret");
        const held = shape.strings.filter((fret): fret is number => Boolean(fret));
        must(held.length === 0 || Math.max(...held) - Math.min(...held) <= 5, "too wide for a hand");
        return { name: text(shape.name, 20), strings: shape.strings };
      });
      return { ...draft, title, shapes };
    }
    case "graph": {
      finite(draft.x.min, draft.x.max);
      must(draft.x.max > draft.x.min, "empty range");
      const parameters = draft.parameters.slice(0, 6).map((item) => {
        finite(item.value, item.min, item.max, item.step);
        must(/^[A-Za-z_]\w{0,20}$/.test(item.name) && item.name !== "x" && item.max > item.min, "bad setting");
        const step = item.step > 0 ? item.step : (item.max - item.min) / 100;
        return { name: item.name, label: text(item.label, 40), unit: text(item.unit, 12, 0), value: within(item.value, item.min, item.max), min: item.min, max: item.max, step };
      });
      const names = parameters.map((item) => item.name);
      must(new Set(names).size === names.length, "two settings with one name");
      const lines = draft.lines.slice(0, 4).map((line) => ({ label: text(line.label, 40), formula: line.formula }));
      const results = draft.results.slice(0, 6).map((item) => ({ label: text(item.label, 40), formula: item.formula, unit: text(item.unit, 12, 0) }));
      must(lines.length + results.length > 0, "nothing to work out");
      must(lines.every((line) => readable(line.formula, ["x", ...names])) && results.every((item) => readable(item.formula, names)), "a formula that cannot be read");
      const values = Object.fromEntries(parameters.map((item) => [item.name, item.value]));
      must(results.every((item) => Number.isFinite(formula(item.formula, names)(values))), "a formula without an answer");
      must(
        lines.every((line) => {
          const work = formula(line.formula, ["x", ...names]);
          return Array.from({ length: 21 }, (_, i) => work({ ...values, x: draft.x.min + ((draft.x.max - draft.x.min) * i) / 20 })).some(Number.isFinite);
        }),
        "a line with no points",
      );
      return { ...draft, title, about: text(draft.about, 240, 0), x: { ...draft.x, label: text(draft.x.label, 40, 0) }, y_label: text(draft.y_label, 40, 0), parameters, lines, results };
    }
    case "quiz": {
      const questions = some(draft.questions, 1, 12).map((item) => {
        const choices = item.choices.map((choice) => text(choice, 160));
        must(choices.length >= 2 && choices.length <= 6, "wrong number of choices");
        must(new Set(choices.map((choice) => choice.toLowerCase())).size === choices.length, "the same choice twice");
        must(Number.isInteger(item.answer) && item.answer >= 0 && item.answer < choices.length, "no right answer");
        return { question: text(item.question, 400), choices, answer: item.answer, why: text(item.why, 400, 0) };
      });
      return { ...draft, title, questions };
    }
    case "flashcards":
      return {
        ...draft, title, language: draft.language && /^[a-z]{2,3}(-[A-Za-z]{2,4})?$/.test(draft.language) ? draft.language : null,
        cards: some(draft.cards, 1, 40).map((card) => ({ front: text(card.front, 200), back: text(card.back, 400) })),
      };
    case "checklist":
      return { ...draft, title, items: some(draft.items, 1, 60).map((item) => text(item, 240)) };
    case "recipe": {
      finite(draft.serves);
      const ingredients = some(draft.ingredients, 1, 40).map((item) => {
        must(item.amount === null || (Number.isFinite(item.amount) && item.amount > 0), "bad amount");
        return { amount: item.amount, unit: text(item.unit, 20, 0), name: text(item.name, 100) };
      });
      return { ...draft, title, serves: within(Math.round(draft.serves), 1, 50), ingredients, steps: some(draft.steps, 1, 24).map((item) => text(item, 400)) };
    }
    case "table": {
      const columns = some(draft.columns, 1, 8).map((name) => text(name, 60, 0));
      const rows = some(draft.rows, 1, 60).map((row) => {
        must(row.length === draft.columns.length, "a row that does not fit");
        return row.slice(0, columns.length).map((cell) => text(cell, 240, 0));
      });
      return { ...draft, title, columns, rows };
    }
    case "chart": {
      const points = some(draft.points, 2, 40).map(({ label, value }) => {
        finite(value);
        return { label: text(label, 40), value };
      });
      const told = numbersIn(given.text);
      return { ...draft, title, unit: text(draft.unit, 16, 0), from: text(draft.from, 160, 0), points, checked: points.every((point) => told.has(point.value)) };
    }
    case "timeline":
      return { ...draft, title, items: some(draft.items, 2, 24).map((item) => ({ when: text(item.when, 40), title: text(item.title, 100), detail: text(item.detail, 300, 0) })) };
    case "diagram": {
      const boxes = some(draft.boxes, 2, 14).map((box) => ({ id: text(box.id, 40), text: text(box.text, 60) }));
      const ids = new Set(boxes.map((box) => box.id));
      must(ids.size === boxes.length, "two boxes with one name");
      const arrows = draft.arrows.slice(0, 24).map((arrow) => ({ from: text(arrow.from, 40), to: text(arrow.to, 40), text: text(arrow.text, 40, 0) }));
      must(arrows.length > 0 && arrows.every((arrow) => ids.has(arrow.from) && ids.has(arrow.to) && arrow.from !== arrow.to), "an arrow to nowhere");
      return { ...draft, title, boxes, arrows };
    }
    case "marks": {
      const media = given.photos[draft.photo - 1] ?? (given.photos.length === 1 ? given.photos[0] : undefined);
      must(media !== undefined, "no such photo");
      const points = some(draft.points, 1, 8).map((point) => {
        must(point.x >= 0 && point.x <= 1 && point.y >= 0 && point.y <= 1, "outside the photo");
        return { x: point.x, y: point.y, text: text(point.text, 200) };
      });
      return { ...draft, title, points, media: media! };
    }
    case "picture":
      return { ...draft, title, describe: text(draft.describe, 1200, 8) };
    case "custom": {
      must(draft.html.length <= MOST_HTML && draft.html.trim().length > 40, "wrong size");
      return { ...draft, title, about: text(draft.about, 240, 0) };
    }
    case "file": {
      const name = draft.name.trim().toLowerCase().replace(/[^a-z0-9.]+/g, "-").slice(-60);
      must(name.split(".").length === 2 && Object.hasOwn(FILE_TYPES, name.split(".")[1]) && !name.startsWith("."), "a kind of file Sennie cannot make");
      return { ...draft, title, name, task: text(draft.task, 6000, 8) };
    }
  }
}

/** The only kinds of file that can be made and kept. None of them runs. */
export const FILE_TYPES: Record<string, string> = {
  pdf: "application/pdf", csv: "text/csv", txt: "text/plain", md: "text/markdown", ics: "text/calendar",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  png: "image/png", mid: "audio/midi", wav: "audio/wav",
};

/** Every number in some text: 1,200 and 1200 are the same, and so are 3.50 and 3.5. */
export const numbersIn = (value: string): Set<number> => new Set((value.match(/-?\d[\d,]*(?:\.\d+)?/g) ?? []).map((found) => Number(found.replace(/,/g, ""))));

// Words about it, for Astra ------------------------------------------------------

const count = (value: number, word: string) => `${value} ${word}${value === 1 ? "" : "s"}`;

/** One line on what is on their screen and how they left it. */
export function describe({ block, state, version, finished, tries }: Pick<Creation, "block" | "state" | "version" | "finished" | "tries">): string {
  const parts = [`${block.type} "${block.title}"${version > 1 ? `, version ${version}` : ""}`];
  if (block.type === "music") {
    const muted = new Set(state.muted ?? []);
    parts.push(`written at ${block.tempo} beats a minute${state.tempo && state.tempo !== block.tempo ? `, they play it at ${state.tempo}` : ""}`);
    parts.push(`${count(barsIn(block), "bar")}, parts: ${block.tracks.map((track, index) => `${track.name}${muted.has(index) ? " (off)" : ""}`).join(", ")}`);
    if (state.loop) parts.push(`repeating bars ${state.loop[0] + 1} to ${state.loop[1] + 1}`);
    if (tries.length > 0) parts.push(`${count(tries.length, "try").replace("trys", "tries")} recorded`);
  } else if (block.type === "quiz") {
    const answers = state.answers ?? [];
    const given = block.questions.filter((_, index) => answers[index] != null);
    const missed = block.questions.filter((item, index) => answers[index] != null && answers[index] !== item.answer);
    parts.push(`${given.length} of ${block.questions.length} answered, ${given.length - missed.length} right`);
    if (missed.length > 0) parts.push(`missed: ${missed.map((item) => item.question.slice(0, 80)).join(" | ")}`);
  } else if (block.type === "flashcards") parts.push(`${count(block.cards.length, "card")}, ${state.known?.length ?? 0} marked as known`);
  else if (block.type === "checklist") parts.push(`${state.done?.length ?? 0} of ${block.items.length} ticked`);
  else if (block.type === "recipe") parts.push(`for ${state.serves ?? block.serves} people, ${state.done?.length ?? 0} of ${block.steps.length} steps ticked`);
  else if (block.type === "graph") {
    const values = block.parameters.map((item) => `${item.label} ${state.values?.[item.name] ?? item.value}${item.unit && ` ${item.unit}`}`);
    if (values.length > 0) parts.push(`set to ${values.join(", ")}`);
  }
  if (finished) parts.push("finished once");
  return parts.join(", ");
}
