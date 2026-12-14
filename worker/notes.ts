import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";
import { dirname } from "node:path";
import { outputToNotesPoly } from "@spotify/basic-pitch";
import * as tf from "@tensorflow/tfjs";
import { setWasmPaths } from "@tensorflow/tfjs-backend-wasm";
import type { Artifacts } from "../src/lib/types.ts";
import { RATE } from "./audio.ts";
import { breathe, median, quantile, spread } from "./stats.ts";

export type Note = NonNullable<Artifacts["notes"]>[number];

// Basic Pitch reads just under two seconds at a time and is unsure near the edges, so windows overlap.
const HOP = 256;
const WINDOW = 2 * RATE - HOP;
const WINDOW_FRAMES = 172;
const OVERLAP = 30;
const STRIDE = WINDOW - OVERLAP * HOP;
/** Turning model output into notes slows down with length, so do it a minute at a time. */
const WINDOWS_AT_ONCE = 36;

const find = createRequire(import.meta.url).resolve;
let loaded: Promise<tf.GraphModel> | undefined;

async function load(): Promise<tf.GraphModel> {
  setWasmPaths(`${dirname(find("@tensorflow/tfjs-backend-wasm"))}/`);
  await tf.setBackend("wasm");
  const folder = dirname(find("@spotify/basic-pitch/model/model.json"));
  const { modelTopology, weightsManifest } = JSON.parse(await readFile(`${folder}/model.json`, "utf8"));
  const weights = await readFile(`${folder}/${weightsManifest[0].paths[0]}`);
  const weightData = new Uint8Array(weights).buffer;
  return tf.loadGraphModel({ load: async () => ({ modelTopology, weightSpecs: weightsManifest[0].weights, weightData }) });
}

/** Every note played, several at once if need be. */
export async function findNotes(samples: Float32Array): Promise<Note[]> {
  const model = await (loaded ??= load());
  const padded = new Float32Array(samples.length + (OVERLAP / 2) * HOP);
  padded.set(samples, (OVERLAP / 2) * HOP);
  const notes: Note[] = [];
  let frames: number[][] = [];
  let onsets: number[][] = [];
  const windows = Math.ceil(samples.length / STRIDE);
  for (let window = 0; window < windows; window++) {
    const input = new Float32Array(WINDOW);
    input.set(padded.subarray(window * STRIDE, window * STRIDE + WINDOW));
    const [frame, onset] = tf.tidy(() =>
      (model.execute(tf.tensor3d(input, [1, WINDOW, 1]), ["Identity_1", "Identity_2"]) as tf.Tensor3D[]).map((out) => out.arraySync()[0].slice(OVERLAP / 2, -OVERLAP / 2)),
    );
    frames.push(...frame);
    onsets.push(...onset);
    await breathe();
    if ((window + 1) % WINDOWS_AT_ONCE === 0 || window === windows - 1) {
      notes.push(...toNotes(frames, onsets, Math.floor(window / WINDOWS_AT_ONCE) * WINDOWS_AT_ONCE));
      frames = [];
      onsets = [];
    }
  }
  const length = (samples.length / RATE) * 1000;
  return withoutEchoes(notes.filter((note) => note.startMs < length)).sort((a, b) => a.startMs - b.startMs || a.midi - b.midi);
}

function toNotes(frames: number[][], onsets: number[][], firstWindow: number): Note[] {
  // Finding starts divides by the biggest change, which is zero in silence.
  if (!frames.some((frame) => frame.some((value) => value > 0.3))) return [];
  // A window moves on by a little less than the frames it gives, so count time window by window.
  const each = WINDOW_FRAMES - OVERLAP;
  const ms = (frame: number) => (((firstWindow + Math.floor(frame / each)) * STRIDE + (frame % each) * HOP) * 1000) / RATE;
  // The last switch is off: it adds notes with no clear start, which are mostly echoes.
  return outputToNotesPoly(frames, onsets, 0.5, 0.3, 5, true, null, null, false).map((note) => ({
    startMs: Math.round(ms(note.startFrame)),
    endMs: Math.round(ms(note.startFrame + note.durationFrames)),
    midi: note.pitchMidi,
    level: Math.round(note.amplitude * 100) / 100,
  }));
}

/** Overtones of a louder note sounding at the same time can look like quiet notes of their own. */
function withoutEchoes(notes: Note[]): Note[] {
  const echo = (note: Note, other: Note) =>
    note.level < 0.5 && note.level < other.level * 0.75 && [12, 19, 24, 28, 31].includes(Math.abs(note.midi - other.midi)) &&
    note.startMs < other.endMs && note.endMs > other.startMs;
  return notes.filter((note) => !notes.some((other) => echo(note, other)));
}

/** When notes start. Notes struck together count once. */
export function onsetsOf(notes: Note[]): number[] {
  const starts: number[] = [];
  for (const { startMs } of notes) if (starts.length === 0 || startMs - starts[starts.length - 1] > 60) starts.push(startMs);
  return starts;
}

/** Notes of one chord never start at quite the same moment. Put them low to high, so two players' chords line up. */
export function struckTogether(notes: Note[]): Note[] {
  const groups: Note[][] = [];
  for (const note of [...notes].sort((a, b) => a.startMs - b.startMs)) {
    const last = groups.at(-1);
    if (last && note.startMs - last[0].startMs <= 60) last.push(note);
    else groups.push([note]);
  }
  return groups.flatMap((group) => group.sort((a, b) => a.midi - b.midi));
}

const SHARES = [1 / 4, 1 / 3, 1 / 2, 3 / 4, 1, 3 / 2, 2, 3, 4];

/** The beat that note starts sit on best. `fit` is how well they do, up to 1. */
export function findBeat(starts: number[]): { bpm: number; fit: number } | null {
  if (starts.length < 8) return null;
  const apart: number[] = [];
  for (let i = 0; i < starts.length; i++) for (let j = i + 1; j < starts.length && starts[j] - starts[i] <= 4000; j++) apart.push(starts[j] - starts[i]);
  if (apart.length === 0) return null;
  // A beat faster than the notes themselves is a guess.
  const fastest = Math.min(240, Math.max(60, 60000 / (quantile(gapsOf(starts), 0.1) * 0.9)));
  let best = { bpm: 0, score: -Infinity, fit: 0 };
  for (let bpm = 40; bpm <= fastest; bpm += 0.25) {
    const fit = apart.reduce((sum, gap) => sum + Math.cos((2 * Math.PI * gap * bpm) / 60000), 0) / apart.length;
    // When several beats fit, lean gently towards an ordinary one.
    const score = fit * Math.exp(-0.5 * (Math.log2(bpm / 110) / 1.2) ** 2);
    if (score > best.score) best = { bpm, score, fit };
  }
  return best;
}

const gapsOf = (starts: number[]) => starts.slice(1).map((start, index) => start - starts[index]);

/** How much gaps between notes vary, in percent. Needs equal notes, or a beat to hold mixed ones against. */
export function unevenness(starts: number[], bpm: number | null): number | null {
  const gaps = gapsOf(starts);
  if (gaps.length < 7) return null;
  const usual = median(gaps);
  const strays = gaps.map((gap) => (gap / usual - 1) * 100);
  if (strays.filter((stray) => Math.abs(stray) < 35).length >= strays.length * 0.8) return spread(strays);
  if (bpm === null) return null;
  const beat = 60000 / bpm;
  const off = (gap: number, share: number) => Math.abs(Math.log(gap / beat / share));
  return spread(
    gaps.filter((gap) => gap < beat * 5).map((gap) => {
      const share = SHARES.reduce((near, option) => (off(gap, option) < off(gap, near) ? option : near));
      return (gap / (share * beat) - 1) * 100;
    }),
  );
}

export type Match = { accuracy: number; deviationMs: number | null };

/** How well a recording follows the one chosen as the version to match. A singer may use another key. */
export function compareNotes(played: Note[], reference: Note[], anyKey: boolean): Match | null {
  if (played.length < 5 || reference.length < 5 || played.length * reference.length > 5e7) return null;
  let pairs: [number, number][] = [];
  for (let shift = anyKey ? -12 : 0; shift <= (anyKey ? 12 : 0); shift++) {
    const found = align(played.map((note) => note.midi + shift), reference.map((note) => note.midi));
    if (found.length > pairs.length || (found.length === pairs.length && shift === 0)) pairs = found;
  }
  const accuracy = (pairs.length / Math.max(played.length, reference.length)) * 100;
  // Timing means nothing unless most of the notes are the same.
  if (pairs.length < 8 || accuracy < 60) return { accuracy, deviationMs: null };
  return { accuracy, deviationMs: inTime(pairs.map(([a, b]) => [reference[b].startMs, played[a].startMs])).deviationMs };
}

/** A written note, in time with the piece as written, that was heard as another one. */
export type Difference = { startMs: number; midi: number; heard: number };
export type Held = { written: number; madeOut: number; different: Difference[]; deviationMs: number | null };

const NEAR_MS = 200;
/** A note in place of another starts with it. This is stricter, because it says that someone played something else. */
const INSTEAD_MS = 120;
/** Real notes are nearly always at least this strong, and about half of the false ones are not. */
export const CLEAR = 0.45;

/**
 * Holds a try against the notes as written. A note that was not made out is not called a mistake: even in a perfect
 * take this program misses up to a third of them when hands play together. So there is no score, only what was heard.
 */
export function holdAgainst(played: Note[], reference: Note[]): Held | null {
  const [mine, wanted] = [struckTogether(played), struckTogether(reference)];
  if (mine.length < 5 || wanted.length < 5 || mine.length * wanted.length > 5e7) return null;
  const pairs = align(mine.map((note) => note.midi), wanted.map((note) => note.midi));
  // Without a good part in common, nothing says which moment belongs to which.
  if (pairs.length < 5 || pairs.length < wanted.length * 0.4) return null;
  // From one note to the next, so that stopping once does not make everything after it late.
  const steps = pairs.slice(1).map(([a, b], i) => [wanted[b].startMs - wanted[pairs[i][1]].startMs, mine[a].startMs - mine[pairs[i][0]].startMs]).filter(([x]) => x > 0);
  if (steps.length === 0) return null;
  const speed = median(steps.map(([x, y]) => y / x));
  const deviationMs = median(steps.map(([x, y]) => Math.abs(y - speed * x)));
  // Someone who stops or speeds up is still playing the piece, so time is taken from the notes around a gap.
  const when = (index: number) => {
    const after = pairs.findIndex(([, b]) => b > index);
    const next = pairs[after];
    const last = pairs[after === -1 ? pairs.length - 1 : after - 1];
    const [x, y] = last ? [wanted[last[1]].startMs, mine[last[0]].startMs] : [wanted[next[1]].startMs, mine[next[0]].startMs];
    const span = last && next ? wanted[next[1]].startMs - x : 0;
    return y + (wanted[index].startMs - x) * (span > 0 ? (mine[next[0]].startMs - y) / span : speed);
  };
  const left = new Set(mine);
  const found = new Set<number>();
  for (const [a, b] of pairs) {
    left.delete(mine[a]);
    found.add(b);
  }
  const nearest = (at: number, within: number, fits: (note: Note) => boolean) => {
    let best: Note | null = null;
    for (const note of left) if (fits(note) && Math.abs(note.startMs - at) <= within && (!best || Math.abs(note.startMs - at) < Math.abs(best.startMs - at))) best = note;
    if (best) left.delete(best);
    return best;
  };
  const missing = wanted.map((note, index) => ({ ...note, at: when(index) })).filter((note, index) => !found.has(index) && !nearest(note.at, NEAR_MS, (other) => other.midi === note.midi));
  const different = missing.flatMap((note): Difference[] => {
    const other = nearest(note.at, INSTEAD_MS, ({ midi, level }) => level >= CLEAR && Math.abs(midi - note.midi) <= 2);
    return other ? [{ startMs: note.startMs, midi: note.midi, heard: other.midi }] : [];
  });
  return { written: wanted.length, madeOut: wanted.length - missing.length, different, deviationMs: pairs.length < 8 ? null : deviationMs };
}

/** The speed and start that fit best, and how far notes usually are from it. Each point is [as written, as played]. */
function inTime(points: number[][]): { speed: number; offset: number; deviationMs: number } {
  const reach = Math.floor(points.length / 2);
  const speed = median(points.slice(reach).map(([x, y], i) => (y - points[i][1]) / Math.max(1, x - points[i][0])));
  const offset = median(points.map(([x, y]) => y - speed * x));
  return { speed, offset, deviationMs: median(points.map(([x, y]) => Math.abs(y - speed * x - offset))) };
}

/** Longest run of notes in the same order in both. */
function align(a: number[], b: number[]): [number, number][] {
  const width = b.length + 1;
  const best = new Uint16Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      best[i * width + j] = a[i] === b[j] ? best[(i + 1) * width + j + 1] + 1 : Math.max(best[(i + 1) * width + j], best[i * width + j + 1]);
  const pairs: [number, number][] = [];
  for (let i = 0, j = 0; i < a.length && j < b.length; ) {
    if (a[i] === b[j]) pairs.push([i++, j++]);
    else if (best[(i + 1) * width + j] >= best[i * width + j + 1]) i++;
    else j++;
  }
  return pairs;
}
