import { createRequire } from "node:module";
import "./quiet.ts"; // Before the next line.
import * as ort from "onnxruntime-node";
import { breathe, median, total } from "./stats.ts";

export const SPEECH_RATE = 16000;
const CHUNK = 512;
/** Silero wants the end of the previous chunk in front of each one. */
const CONTEXT = 64;
const CHUNK_MS = (CHUNK / SPEECH_RATE) * 1000;
const START = 0.5;
const STOP = 0.35;
const SHORTEST_GAP_MS = 100;
const SHORTEST_SPEECH_MS = 250;
/** Shorter gaps are part of ordinary speech. */
export const PAUSE_MS = 500;

export type Span = [number, number];

let session: Promise<ort.InferenceSession> | undefined;

const load = () =>
  (session ??= ort.InferenceSession.create(createRequire(import.meta.url).resolve("avr-vad/silero_vad_v5.onnx"), {
    intraOpNumThreads: 1,
    interOpNumThreads: 1,
    logSeverityLevel: 3,
  }));

/** Where someone is speaking, in ms from the start of these 16 kHz samples. */
export async function findSpeech(samples: Float32Array): Promise<Span[]> {
  const model = await load();
  const rate = new ort.Tensor("int64", BigInt64Array.from([BigInt(SPEECH_RATE)]), []);
  let state = new ort.Tensor("float32", new Float32Array(256), [2, 1, 128]);
  const input = new Float32Array(CONTEXT + CHUNK);
  const spans: Span[] = [];
  let start: number | null = null;
  let quietFrom: number | null = null;
  const close = (end: number) => {
    if (start !== null && end - start >= SHORTEST_SPEECH_MS) spans.push([Math.round(start), Math.round(end)]);
    start = quietFrom = null;
  };
  const chunks = Math.ceil(samples.length / CHUNK);
  for (let chunk = 0; chunk < chunks; chunk++) {
    input.copyWithin(0, CHUNK);
    input.fill(0, CONTEXT);
    input.set(samples.subarray(chunk * CHUNK, (chunk + 1) * CHUNK), CONTEXT);
    const result = await model.run({ input: new ort.Tensor("float32", input, [1, input.length]), state, sr: rate });
    state = result.stateN as ort.TypedTensor<"float32">;
    const chance = (result.output.data as Float32Array)[0];
    const now = chunk * CHUNK_MS;
    if (chance >= START) {
      start ??= now;
      quietFrom = null;
    } else if (start !== null && chance < STOP) {
      quietFrom ??= now;
      if (now - quietFrom >= SHORTEST_GAP_MS) close(quietFrom);
    }
    if (chunk % 1000 === 0) await breathe();
  }
  close(quietFrom ?? (samples.length / SPEECH_RATE) * 1000);
  return spans;
}

/** The parts of `spans` that are not inside any of `cuts`. */
export function without(spans: Span[], cuts: Span[]): Span[] {
  return cuts.reduce<Span[]>(
    (left, [from, to]) => left.flatMap(([start, end]): Span[] => ([[start, Math.min(end, from)], [Math.max(start, to), end]] as Span[]).filter(([a, b]) => b > a)),
    spans,
  );
}

const seconds = (spans: Span[]) => total(spans.map(([start, end]) => end - start)) / 1000;

const words = (text: string) => [...new Intl.Segmenter(undefined, { granularity: "word" }).segment(text)].filter((part) => part.isWordLike).length;

const FILLERS = /(?<![\p{L}'’-])(?:u+m+|u+h+(?![\s-]?huh)|e+r+m+)(?![\p{L}'’-])/giu;
export const fillers = (text: string) => [...text.matchAll(FILLERS)].length;

/** "um" is an ordinary word in German and Portuguese, so guess the language when nobody said. */
const COMMON = new Set("the and i you to a it is that of in was so we my".split(" "));
const isEnglish = (text: string, language: string | null) => {
  if (language) return /^en\b/i.test(language);
  const all = text.toLowerCase().split(/[^\p{L}']+/u).filter(Boolean);
  return all.filter((word) => COMMON.has(word)).length >= all.length * 0.1;
};

export type SpeechNumbers = { metric: string; value: number; span?: Span; estimated?: boolean }[];

/**
 * `spans` is the speech inside this activity, `cuts` the music inside it.
 * `transcript` is null when the words cannot be tied to this activity.
 */
export function speechNumbers(spans: Span[], cuts: Span[], transcript: string | null, language: string | null): SpeechNumbers {
  const spoken = seconds(spans);
  if (spoken < 1) return [];
  const numbers: SpeechNumbers = [{ metric: "speech_seconds", value: spoken }];

  const gaps = spans.slice(1).map(([start], index): Span => [spans[index][1], start]);
  const pauses = gaps.filter((gap) => gap[1] - gap[0] >= PAUSE_MS && without([gap], cuts).length === 1 && seconds(without([gap], cuts)) === seconds([gap]));
  numbers.push({ metric: "pause_count", value: pauses.length });
  if (pauses.length > 0) {
    const longest = pauses.reduce((best, gap) => (gap[1] - gap[0] > best[1] - best[0] ? gap : best));
    numbers.push({ metric: "median_pause", value: median(pauses.map(([start, end]) => end - start)) / 1000 });
    numbers.push({ metric: "longest_pause", value: seconds([longest]), span: longest });
  }

  if (transcript === null) return numbers;
  const count = words(transcript);
  const whole: Span = [spans[0][0], spans[spans.length - 1][1]];
  const pace = (count / spoken) * 60;
  // Outside this range the words and the sound cannot belong together.
  if (count >= 5 && spoken >= 3 && pace >= 40 && pace <= 400) {
    numbers.push({ metric: "speaking_pace", value: (count / seconds(without([whole], cuts))) * 60, span: whole, estimated: true });
    numbers.push({ metric: "articulation_rate", value: pace, estimated: true });
  }
  if (count > 0 && isEnglish(transcript, language)) numbers.push({ metric: "filler_words", value: fillers(transcript), estimated: true });
  return numbers;
}
