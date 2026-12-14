import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { quantile } from "./stats.ts";

export const MAX_SECONDS = 20 * 60;
/** Basic Pitch and the pitch line use this rate. */
export const RATE = 22050;
const TIMEOUT = 120_000;

/** The file itself is the problem, so trying again will not help. */
export class Unmeasurable extends Error {}

// Only real recordings. Without this a file could be a playlist that makes ffmpeg open other files or addresses.
const SAFE = ["-protocol_whitelist", "file", "-format_whitelist", "mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,mp3,wav,ogg"];

/** Is there sound, and how long is the recording if the file says so. */
export async function probe(file: string): Promise<{ sound: boolean; seconds: number | null }> {
  try {
    const args = ["-v", "error", ...SAFE, "-show_entries", "stream=codec_type:format=duration", "-of", "json", `file:${file}`];
    const { stdout } = await promisify(execFile)("ffprobe", args, { timeout: TIMEOUT });
    const { streams = [], format = {} } = JSON.parse(stdout) as { streams?: { codec_type?: string }[]; format?: { duration?: string } };
    if (!streams.some((stream) => stream.codec_type === "audio" || stream.codec_type === "video")) throw new Unmeasurable("unreadable");
    const seconds = Number(format.duration);
    return { sound: streams.some((stream) => stream.codec_type === "audio"), seconds: seconds > 0 ? seconds : null };
  } catch (error) {
    if (error instanceof Unmeasurable) throw error;
    // ffprobe ran and said no, as opposed to ffprobe missing or being stopped.
    if (typeof (error as { code?: unknown }).code === "number") throw new Unmeasurable("unreadable");
    throw error;
  }
}

/** How long a recording is by its own contents. Files from a browser do not say, and what a file says can be wrong. */
export async function lengthOf(file: string): Promise<number> {
  await probe(file);
  const args = ["-v", "error", ...SAFE, "-show_entries", "packet=pts_time,duration_time", "-of", "csv=p=0", `file:${file}`];
  const { stdout } = await promisify(execFile)("ffprobe", args, { timeout: TIMEOUT, maxBuffer: 64 * 1024 * 1024 });
  let [from, to] = [Infinity, 0];
  for (const line of stdout.split("\n")) {
    const [at, lasts] = line.split(",").map(Number);
    if (!line || !Number.isFinite(at)) continue;
    from = Math.min(from, at);
    to = Math.max(to, at + (lasts || 0));
  }
  if (to === 0) throw new Unmeasurable("unreadable");
  return to - Math.max(0, from);
}

/** One channel of sound from any audio or video file, at most MAX_SECONDS of it. */
export function decode(file: string, rate = RATE): Promise<Float32Array> {
  return new Promise((resolve, reject) => {
    const args = ["-v", "error", "-nostdin", ...SAFE, "-i", `file:${file}`, "-map", "0:a:0", "-t", String(MAX_SECONDS), "-ac", "1"];
    // Keeps times true when the sound starts late or has holes in it.
    args.push("-af", "aresample=async=1:first_pts=0", "-ar", String(rate), "-f", "f32le", "pipe:1");
    const child = spawn("ffmpeg", args, { stdio: ["ignore", "pipe", "ignore"], timeout: TIMEOUT });
    const chunks: Buffer[] = [];
    child.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === null) return reject(new Error("ffmpeg was stopped"));
      const bytes = Buffer.concat(chunks);
      const samples = new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength - (bytes.byteLength % 4)));
      // A recording cut short still has a good beginning, so keep what there is.
      if (samples.length === 0) return reject(new Unmeasurable("unreadable"));
      resolve(samples);
    });
  });
}

/** Loudness from 0 to 1 in at most 60 steps, against the loudest one. Silence stays at 0. */
export function peaksOf(samples: Float32Array, steps = 60): number[] {
  const count = Math.min(steps, samples.length);
  const levels = Array.from({ length: count }, (_, step) => {
    const from = Math.floor((step * samples.length) / count);
    return rms(samples, from, Math.floor(((step + 1) * samples.length) / count));
  });
  const top = Math.max(...levels);
  return levels.map((level) => (top < 0.0005 ? 0 : Math.round((level / top) * 100) / 100));
}

export function rms(samples: Float32Array, from: number, to: number): number {
  let sum = 0;
  for (let i = from; i < to; i++) sum += samples[i] * samples[i];
  return Math.sqrt(sum / Math.max(1, to - from));
}

/** Range between the loud and quiet parts in dB, ignoring near silence. null with under two seconds of sound. */
export function dynamics(samples: Float32Array, rate = RATE): number | null {
  const step = Math.round(rate / 10);
  const levels: number[] = [];
  for (let at = 0; at + step <= samples.length; at += step) levels.push(20 * Math.log10(rms(samples, at, at + step) + 1e-9));
  if (levels.length === 0) return null;
  const top = quantile(levels, 0.95);
  const heard = levels.filter((level) => level > Math.max(top - 40, -60));
  return heard.length < 20 ? null : quantile(heard, 0.95) - quantile(heard, 0.1);
}

/** The same for struck notes, from how loud each one starts. */
export function strokes(samples: Float32Array, starts: number[], rate = RATE): number | null {
  const step = Math.round(rate / 10);
  const levels = starts.flatMap((start) => {
    const at = Math.max(0, Math.round((start * rate) / 1000));
    const loud = [0, step / 2, step].map((more) => at + Math.round(more)).filter((from) => from + step <= samples.length).map((from) => rms(samples, from, from + step));
    return loud.length > 0 ? [20 * Math.log10(Math.max(...loud) + 1e-9)] : [];
  });
  return levels.length < 8 ? null : quantile(levels, 0.95) - quantile(levels, 0.1);
}
