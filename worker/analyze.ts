import { METRICS } from "../src/lib/metrics.ts";
import type { ActivityKind } from "../src/lib/activities.ts";
import type { Artifacts, Measurement, Quality } from "../src/lib/types.ts";
import { decode, dynamics, peaksOf, probe, RATE, strokes } from "./audio.ts";
import { CLEAR, compareNotes, findBeat, findNotes, onsetsOf, unevenness, type Note } from "./notes.ts";
import { pitchLine, pitchQuality, steadiness, STEP_MS, sungNotes, vibrato } from "./pitch.ts";
import { findSpeech, SPEECH_RATE, speechNumbers, without, type Span } from "./speech.ts";
import { total } from "./stats.ts";

/** Goes up whenever numbers could come out differently. */
export const VERSION = "3";

export type Segment = {
  kind: ActivityKind;
  startMs: number | null;
  endMs: number | null;
  language?: string | null;
  /** Notes of the recording they chose as the version to match. */
  reference?: Note[] | null;
  /** False for a part nobody wants numbers about. It still says whose words and music are whose. */
  measure?: boolean;
};

export type Analysis = { artifacts: Artifacts; measurements: Measurement[][] };

const MUSIC: readonly ActivityKind[] = ["singing", "instrument_practice", "music_creation"];
const MAX_PITCH_POINTS = 6000;

const needs = (kind: ActivityKind, metric: string) => METRICS[metric].kinds.includes(kind);

/** `seconds` is how long the recording is said to be, for files that do not say it themselves. */
export async function analyze(file: string, segments: Segment[], transcript: string | null, seconds: number | null): Promise<Analysis> {
  const about = await probe(file);
  const samples = about.sound ? await decode(file) : new Float32Array(0);
  const length = Math.round((about.seconds ?? Math.max(samples.length / RATE, seconds ?? 0)) * 1000);
  const spans = segments.map(({ startMs, endMs }): Span => [Math.max(0, startMs ?? 0), Math.min(length, endMs ?? length)]);
  const artifacts: Artifacts = about.sound ? { peaks: peaksOf(samples) } : {};
  const measurements: Measurement[][] = [];
  let voice: Promise<Float32Array> | undefined;
  const speechIn = async ([from, to]: Span) => {
    const all = await (voice ??= decode(file, SPEECH_RATE));
    const part = all.subarray((from * SPEECH_RATE) / 1000, (to * SPEECH_RATE) / 1000);
    return (await findSpeech(part)).map(([start, end]): Span => [start + from, end + from]);
  };

  for (const [index, segment] of segments.entries()) {
    const [from, to] = spans[index];
    const found: Measurement[] = [];
    measurements.push(found);
    if (to <= from || segment.measure === false) continue;
    const add = (metric: string, value: number, quality: Quality, span?: Span) => {
      const { label, unit, method, kinds } = METRICS[metric];
      if (!kinds.includes(segment.kind) || !Number.isFinite(value)) return;
      const [startMs, endMs] = span ?? [segment.startMs, segment.endMs];
      found.push({ metric, label, value: Math.round(value * 1000) / 1000, unit, startMs, endMs, method, quality });
    };
    add("activity_seconds", (to - from) / 1000, "valid");
    const sound = samples.subarray((from * RATE) / 1000, (to * RATE) / 1000);
    if (sound.length === 0) continue;

    if (needs(segment.kind, "speech_seconds")) {
      // Music inside this part never counts as speaking.
      const music = spans.filter((_, other) => MUSIC.includes(segments[other].kind));
      const speech = without(await speechIn([from, to]), music);
      artifacts.speech = join([...(artifacts.speech ?? []), ...speech]);
      const words = ownsWords(index, segments, spans, length) ? transcript : null;
      for (const { metric, value, span, estimated } of speechNumbers(speech, music, words, segment.language ?? null))
        add(metric, value, estimated ? "estimated" : "valid", span);
    }

    let notes: Note[] = [];
    let quality: Quality | null = null;
    if (segment.kind === "singing") {
      const line = await pitchLine(sound);
      quality = pitchQuality(line);
      const sung = quality ? sungNotes(line.midi) : [];
      if (!quality || sung.length === 0) continue;
      notes = sung.map(({ start, end, midi }) => ({ startMs: from + start * STEP_MS, endMs: from + end * STEP_MS, midi: Math.round(midi), level: 1, cents: Math.round((midi - Math.round(midi)) * 100) }));
      add("pitch_steadiness", steadiness(line.midi, sung) ?? NaN, quality);
      add("vibrato_rate", vibrato(line.midi, sung) ?? NaN, quality);
      add("longest_note", Math.max(...notes.map((note) => note.endMs - note.startMs)) / 1000, quality);
      artifacts.pitch = addPitch(artifacts.pitch, line.midi, from, Math.min(length, (samples.length / RATE) * 1000));
    } else if (needs(segment.kind, "tempo")) {
      notes = (await findNotes(sound)).map((note) => ({ ...note, startMs: note.startMs + from, endMs: note.endMs + from }));
      // Talking between takes is not playing. A song being made may have a voice in it, so leave that alone.
      if (segment.kind === "instrument_practice") {
        const talk = await speechIn([from, to]);
        notes = notes.filter((note) => !talk.some(([start, end]) => note.startMs < end && note.endMs > start));
      }
      if (notes.length < 5) continue;
      quality = "estimated";
      const starts = onsetsOf(notes);
      const beat = findBeat(starts);
      // With few notes, some beat fits nearly anything: of random timings with 8 notes, one in five reaches 0.5.
      const sure = beat && beat.fit >= (starts.length < 16 ? 0.7 : 0.5);
      if (beat && beat.fit >= 0.3) add("tempo", beat.bpm, sure ? quality : "unreliable");
      add("timing_evenness", unevenness(starts, sure ? beat.bpm : null) ?? NaN, quality);
    }
    if (!quality) continue;
    artifacts.notes = [...(artifacts.notes ?? []), ...notes].sort((a, b) => a.startMs - b.startMs);
    // An echo is faint, and one is enough to make a scale look higher than it went.
    const clear = notes.filter((note) => note.level >= CLEAR);
    if (clear.length > 0) {
      add("lowest_note", Math.min(...clear.map((note) => note.midi)), quality);
      add("highest_note", Math.max(...clear.map((note) => note.midi)), quality);
    }
    add("note_count", notes.length, quality);
    // A struck note dies away by itself, so only its start says how loud it was played.
    add("dynamics", (segment.kind === "singing" ? dynamics(sound) : strokes(sound, onsetsOf(notes).map((start) => start - from))) ?? NaN, quality === "valid" ? "estimated" : quality);
    const match = segment.reference && compareNotes(notes, segment.reference, segment.kind === "singing");
    if (match) {
      const sure = quality === "unreliable" ? quality : "estimated";
      // Playing the same notes twice gave anything from 65 to 100%, so this is kept but never shown as how well it went.
      add("note_accuracy", match.accuracy, "unreliable");
      add("timing_deviation", match.deviationMs ?? NaN, sure);
    }
  }
  return { artifacts, measurements };
}

/**
 * The transcript has no times in it. Its words belong to this part only if nothing else in the recording
 * could hold any: other parts are the same stretch or just playing, and together they cover nearly all of it.
 */
function ownsWords(index: number, segments: Segment[], spans: Span[], length: number): boolean {
  const same = (other: number) => spans[other][0] === spans[index][0] && spans[other][1] === spans[index][1];
  if (!segments.every(({ kind }, other) => kind !== "singing" && kind !== "music_creation" && (same(other) || kind === "instrument_practice"))) return false;
  const uncovered = total(without([[0, length]], spans).map(([start, end]) => end - start));
  return uncovered <= Math.max(2000, length * 0.1);
}

function join(spans: Span[]): Span[] {
  const joined: Span[] = [];
  for (const [start, end] of spans.sort((a, b) => a[0] - b[0])) {
    const last = joined[joined.length - 1];
    if (last && start <= last[1]) last[1] = Math.max(last[1], end);
    else joined.push([start, end]);
  }
  return joined;
}

/** Puts this part's pitch on a line for the whole recording, thinned out when it is long. */
function addPitch(line: Artifacts["pitch"], midi: (number | null)[], from: number, length: number): NonNullable<Artifacts["pitch"]> {
  const stepMs = line?.stepMs ?? STEP_MS * Math.ceil(length / STEP_MS / MAX_PITCH_POINTS);
  const whole = line?.midi ?? Array<number | null>(Math.ceil(length / stepMs)).fill(null);
  for (let at = Math.ceil(from / stepMs); at < whole.length; at++) {
    const value = midi[Math.round((at * stepMs - from) / STEP_MS)];
    if (value != null) whole[at] = Math.round(value * 100) / 100;
  }
  return { stepMs, midi: whole };
}
