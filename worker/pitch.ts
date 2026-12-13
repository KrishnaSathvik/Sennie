import { RATE, rms } from "./audio.ts";
import type { Quality } from "../src/lib/types.ts";
import { breathe, median, quantile, spread } from "./stats.ts";

export const STEP_MS = 20;
const STEP = (RATE * STEP_MS) / 1000;
const WINDOW = 1024;
/** C2 to about F6, the whole range of singing. */
const LOWEST = 65;
const HIGHEST = 1400;
const LONGEST_LAG = Math.ceil(RATE / LOWEST);
const SHORTEST_LAG = Math.floor(RATE / HIGHEST);
/** YIN's measure of how unlike a repeating wave this is. 0 is perfect. */
const CLEAR = 0.15;

export type PitchLine = {
  midi: (number | null)[];
  /** How much of the sound had one clear pitch, 0 to 1. */
  clear: number;
};

/** One voice's pitch, from the YIN method (de Cheveigné and Kawahara, 2002). null where there is no single clear pitch. */
export async function pitchLine(samples: Float32Array): Promise<PitchLine> {
  const count = Math.max(0, Math.floor((samples.length - WINDOW - LONGEST_LAG) / STEP) + 1);
  const levels = Array.from({ length: count }, (_, step) => 20 * Math.log10(rms(samples, step * STEP, step * STEP + WINDOW) + 1e-9));
  if (count === 0) return { midi: [], clear: 0 };
  const floor = Math.max(quantile(levels, 0.95) - 35, -55);
  const midi: (number | null)[] = [];
  let heard = 0;
  const unlike = new Float64Array(LONGEST_LAG + 2);
  for (let step = 0; step < count; step++) {
    if (step % 250 === 0) await breathe();
    if (levels[step] < floor) {
      midi.push(null);
      continue;
    }
    heard++;
    midi.push(pitchAt(samples, step * STEP, unlike));
  }
  // The window is centred on its middle, so shift the line to match the clock.
  const late = Math.round(WINDOW / 2 / STEP);
  return { midi: [...Array(late).fill(null), ...midi], clear: heard === 0 ? 0 : midi.filter((note) => note !== null).length / heard };
}

function pitchAt(samples: Float32Array, at: number, unlike: Float64Array): number | null {
  let sum = 0;
  unlike[0] = 1;
  for (let lag = 1; lag <= LONGEST_LAG; lag++) {
    let difference = 0;
    for (let i = at; i < at + WINDOW; i++) {
      const gap = samples[i] - samples[i + lag];
      difference += gap * gap;
    }
    sum += difference;
    unlike[lag] = sum === 0 ? 1 : (difference * lag) / sum;
  }
  for (let lag = SHORTEST_LAG; lag < LONGEST_LAG; lag++) {
    if (unlike[lag] >= CLEAR) continue;
    while (lag + 1 < LONGEST_LAG && unlike[lag + 1] < unlike[lag]) lag++;
    const [left, here, right] = [unlike[lag - 1], unlike[lag], unlike[lag + 1]];
    const bend = left - 2 * here + right;
    const exact = lag + (bend > 0 ? (left - right) / (2 * bend) : 0);
    return fundamental(samples, at, RATE / exact) ? 69 + 12 * Math.log2(RATE / exact / 440) : null;
  }
  return null;
}

/**
 * A chord repeats too, at a pitch far below any of its notes. One voice has real strength at the pitch itself.
 */
function fundamental(samples: Float32Array, at: number, hz: number): boolean {
  let energy = 0;
  const sums = new Float64Array(6);
  for (let i = 0; i < WINDOW; i++) {
    const value = samples[at + i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / WINDOW));
    energy += value * value;
    for (let harmonic = 1; harmonic <= 3; harmonic++) {
      const angle = (2 * Math.PI * hz * harmonic * i) / RATE;
      sums[2 * harmonic - 2] += value * Math.cos(angle);
      sums[2 * harmonic - 1] += value * Math.sin(angle);
    }
  }
  // 1 for a pure tone, given this window's shape.
  const share = (harmonic: number) => (sums[2 * harmonic - 2] ** 2 + sums[2 * harmonic - 1] ** 2) / (energy * WINDOW * 0.333);
  return share(1) >= 0.02 && share(1) + share(2) + share(3) >= 0.15;
}

export type SungNote = { start: number; end: number; midi: number };

const average = (line: (number | null)[], at: number, reach: number): number => {
  let sum = 0;
  let count = 0;
  for (let i = Math.max(0, at - reach); i <= Math.min(line.length - 1, at + reach); i++) {
    if (line[i] === null) continue;
    sum += line[i]!;
    count++;
  }
  return sum / count;
};

/** Splits the line into notes, in steps. Vibrato is smoothed away first so it does not cut a note up. */
export function sungNotes(midi: (number | null)[]): SungNote[] {
  const notes: SungNote[] = [];
  let from = 0;
  while (from < midi.length) {
    if (midi[from] === null) {
      from++;
      continue;
    }
    let to = from + 1;
    while (to < midi.length && midi[to] !== null && Math.abs(midi[to]! - midi[to - 1]!) < 3) to++;
    const run = midi.slice(from, to);
    const smooth = run.map((_, at) => average(run, at, 4));
    let start = 0;
    for (let at = 1; at <= smooth.length; at++) {
      if (at < smooth.length && Math.abs(smooth[at] - median(smooth.slice(Math.max(start, at - 25), at))) < 0.6) continue;
      if (at - start >= 6) notes.push({ start: from + start, end: from + at, midi: median(run.slice(start, at) as number[]) });
      start = at;
    }
    from = to;
  }
  return notes;
}

/** Half a second or more on one note. */
const held = (notes: SungNote[]) => notes.filter((note) => note.end - note.start >= 500 / STEP_MS);

/** Cents either side of the middle of held notes, with vibrato smoothed away. */
export function steadiness(midi: (number | null)[], notes: SungNote[]): number | null {
  const each = held(notes).map((note) => {
    const run = midi.slice(note.start, note.end);
    return spread(run.map((_, at) => average(run, at, 4) * 100).slice(4, -4));
  });
  return each.length === 0 ? null : median(each);
}

/** Pitch waves per second, when a held note clearly has them. */
export function vibrato(midi: (number | null)[], notes: SungNote[]): number | null {
  const rates: number[] = [];
  for (const note of notes) {
    if (note.end - note.start < 800 / STEP_MS) continue;
    const run = midi.slice(note.start, note.end) as number[];
    const wave = run.map((value, at) => (value - average(run, at, 12)) * 100).slice(3, -3);
    const power = wave.reduce((sum, value) => sum + value * value, 0) / wave.length;
    let best = { rate: 0, share: 0 };
    for (let rate = 3.5; rate <= 9; rate += 0.05) {
      let real = 0;
      let imaginary = 0;
      wave.forEach((value, at) => {
        const angle = (2 * Math.PI * rate * at * STEP_MS) / 1000;
        real += value * Math.cos(angle);
        imaginary += value * Math.sin(angle);
      });
      const share = (2 * (real * real + imaginary * imaginary)) / (wave.length * wave.length * power);
      if (share > best.share) best = { rate, share };
    }
    // At least 15 cents each way, and mostly one steady wave.
    if (Math.sqrt(2 * power) >= 15 && best.share >= 0.5) rates.push(best.rate);
  }
  return rates.length === 0 ? null : median(rates);
}

/** null means too little of it had one clear pitch to say anything, as with backing music or noise. */
export function pitchQuality({ clear }: PitchLine): Quality | null {
  if (clear >= 0.85) return "valid";
  return clear >= 0.5 ? "unreliable" : null;
}
