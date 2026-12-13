// Sounds with known answers, made in code or with macOS `say`.
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const RATE = 22050;
export const folder = mkdtempSync(join(tmpdir(), "lilt-test-"));
process.on("exit", () => rmSync(folder, { recursive: true, force: true }));

export const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

/** The same numbers every run, so a failure can be repeated. */
export function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const silence = (seconds: number) => new Float32Array(Math.round(seconds * RATE));
export const noise = (seconds: number, level: number, seed = 1) => {
  const next = random(seed);
  return silence(seconds).map(() => (next() * 2 - 1) * level);
};

/** A voice-like tone: harmonics that fade, with pitch moving around `midi` by `cents(t)`. */
export function tone(midi: number, seconds: number, cents: (t: number) => number = () => 0, level = 0.2): Float32Array {
  let phase = 0;
  return silence(seconds).map((_, i) => {
    const t = i / RATE;
    phase += (2 * Math.PI * hz(midi + cents(t) / 100)) / RATE;
    const fade = Math.min(1, t / 0.03, (seconds - t) / 0.03);
    return level * fade * (Math.sin(phase) + 0.5 * Math.sin(2 * phase) + 0.3 * Math.sin(3 * phase) + 0.15 * Math.sin(4 * phase));
  });
}

/** A plucked note that dies away, like a piano or guitar. */
export function pluck(midi: number, seconds: number, level = 0.3): Float32Array {
  return silence(seconds).map((_, i) => {
    const t = i / RATE;
    const at = (n: number) => Math.sin(2 * Math.PI * hz(midi) * n * t) * Math.exp(-t * (2.5 + n)) / n;
    return level * Math.min(1, t / 0.004, (seconds - t) / 0.01) * (at(1) + at(2) + at(3) + at(4));
  });
}

export function place(seconds: number, parts: { at: number; sound: Float32Array }[]): Float32Array {
  const all = silence(seconds);
  for (const { at, sound } of parts) {
    const start = Math.round(at * RATE);
    for (let i = 0; i < sound.length && start + i < all.length; i++) all[start + i] += sound[i];
  }
  return all;
}

export const joined = (...parts: Float32Array[]): Float32Array => {
  const all = new Float32Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    all.set(part, at);
    at += part.length;
  }
  return all;
};

let made = 0;
export const path = (ending: string) => join(folder, `${++made}.${ending}`);

/** Writes a 16-bit mono WAV file. */
export function wav(samples: Float32Array): string {
  const file = path("wav");
  const bytes = Buffer.alloc(44 + samples.length * 2);
  bytes.write("RIFF", 0);
  bytes.writeUInt32LE(36 + samples.length * 2, 4);
  bytes.write("WAVEfmt ", 8);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(RATE, 24);
  bytes.writeUInt32LE(RATE * 2, 28);
  bytes.writeUInt16LE(2, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write("data", 36);
  bytes.writeUInt32LE(samples.length * 2, 40);
  samples.forEach((value, i) => bytes.writeInt16LE(Math.round(Math.max(-1, Math.min(1, value)) * 32767), 44 + i * 2));
  writeFileSync(file, bytes);
  return file;
}

export function ffmpeg(ending: string, ...args: string[]): string {
  const file = path(ending);
  execFileSync("ffmpeg", ["-v", "error", "-y", ...args, file]);
  return file;
}

/** Speech from macOS, with silence at both ends trimmed. [[slnc 1500]] in the text is a pause in ms. */
export function say(text: string): Float32Array {
  const spoken = path("aiff");
  execFileSync("say", ["-v", "Samantha", "-r", "170", "-o", spoken, text]);
  const raw = execFileSync("ffmpeg", ["-v", "error", "-i", spoken, "-ac", "1", "-ar", String(RATE), "-f", "f32le", "pipe:1"], { maxBuffer: 1 << 28 });
  const samples = new Float32Array(new Uint8Array(raw).buffer);
  const loud = (value: number) => Math.abs(value) > 0.003;
  return samples.slice(samples.findIndex(loud), samples.findLastIndex(loud) + 1);
}

/** The stretches of near silence at least `seconds` long, read straight from the samples. */
export function quietParts(samples: Float32Array, seconds: number): number[] {
  const step = Math.round(RATE / 200);
  const parts: number[] = [];
  let run = 0;
  for (let at = 0; at < samples.length; at += step) {
    const quiet = samples.subarray(at, at + step).every((value) => Math.abs(value) < 0.003);
    if (quiet) run += step / RATE;
    if (!quiet || at + step >= samples.length) {
      if (run >= seconds) parts.push(run);
      run = 0;
    }
  }
  return parts;
}
