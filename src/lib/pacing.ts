/** A breath between two sentences, in seconds. The voice leaves anything from 0.1 to 1.6 by itself. */
export const BREATH = 0.4;
const QUIET = 0.015;
const MARGIN = 0.06; // So that a soft first or last letter is never cut.

/** The part of a spoken piece worth playing, in seconds. All of it when it is silent throughout. */
export function spokenPart(samples: Float32Array, rate: number): { from: number; to: number } {
  let first = 0;
  while (first < samples.length && Math.abs(samples[first]) < QUIET) first++;
  if (first === samples.length) return { from: 0, to: samples.length / rate };
  let last = samples.length - 1;
  while (Math.abs(samples[last]) < QUIET) last--;
  return { from: Math.max(0, first / rate - MARGIN), to: Math.min(samples.length / rate, (last + 1) / rate + MARGIN) };
}

/** How long to show words that could not be said, in seconds. */
export const readingTime = (text: string) => Math.min(12, Math.max(1.5, text.length / 15));
