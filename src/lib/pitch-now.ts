/**
 * The pitch of one voice or instrument in a short piece of sound, in hertz, or null when there is no clear one.
 * It looks for the shortest wait after which the sound repeats itself.
 */
export function pitchOf(samples: Float32Array, rate: number): number | null {
  const size = Math.floor(samples.length / 2);
  let power = 0;
  for (let i = 0; i < size; i++) power += samples[i] ** 2;
  if (Math.sqrt(power / size) < 0.006) return null;
  const shortest = Math.floor(rate / 1400);
  const longest = Math.min(size, Math.ceil(rate / 55));
  const differs = new Float32Array(longest + 1);
  let total = 0;
  for (let wait = 1; wait <= longest; wait++) {
    let sum = 0;
    for (let i = 0; i < size; i++) sum += (samples[i] - samples[i + wait]) ** 2;
    total += sum;
    differs[wait] = total === 0 ? 1 : (sum * wait) / total;
  }
  for (let wait = shortest; wait < longest; wait++) {
    if (differs[wait] >= 0.15) continue;
    while (wait + 1 < longest && differs[wait + 1] < differs[wait]) wait++;
    // The true low point lies between samples, so fit a curve through three of them.
    const [a, b, c] = [differs[wait - 1], differs[wait], differs[wait + 1]];
    const shift = a + c - 2 * b === 0 ? 0 : (a - c) / (2 * (a + c - 2 * b));
    return rate / (wait + shift);
  }
  return null;
}

/** How far a pitch is from a note, in hundredths of a key, in whichever octave is nearest. */
export function centsFrom(hertz: number, midi: number): number {
  const away = 1200 * Math.log2(hertz / 440) - (midi - 69) * 100;
  return away - 1200 * Math.round(away / 1200);
}
