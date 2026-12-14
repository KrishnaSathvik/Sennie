import { MEDIA_SECONDS } from "@/lib/budget";
import type { Media } from "@/lib/types";

const MB = 1024 * 1024;
export const LIMITS = { audioSeconds: MEDIA_SECONDS.audio, videoSeconds: MEDIA_SECONDS.video, audioBytes: 36_000_000, videoBytes: 50 * MB, imageBytes: 10 * MB, attachments: 4 };
export const LIMITS_TEXT = "Up to 4 at a time. Sound up to 5 minutes or 36 MB, video up to a minute or 50 MB, photos up to 10 MB.";
/** Five minutes by a phone is sometimes a moment more. The server allows five seconds. */
const ROUNDING = 3;
export const ACCEPTS = { audio: "audio/*,.m4a,.mp3,.wav", media: "image/jpeg,image/png,image/webp,video/mp4,video/webm,video/quicktime,.mov" };

/** Something on this phone that is not sent yet. */
export type Draft = Media & { blob: Blob; url: string; originalSound: boolean };

// The same formats under the other names browsers give them.
const TYPES: Record<string, string> = {
  "audio/mp4": "audio/mp4", "audio/x-m4a": "audio/mp4", "audio/m4a": "audio/mp4", m4a: "audio/mp4",
  "audio/mpeg": "audio/mpeg", "audio/mp3": "audio/mpeg", mp3: "audio/mpeg",
  "audio/wav": "audio/wav", "audio/x-wav": "audio/wav", "audio/wave": "audio/wav", "audio/vnd.wave": "audio/wav", wav: "audio/wav",
  "audio/ogg": "audio/ogg", ogg: "audio/ogg", "audio/webm": "audio/webm",
  "video/mp4": "video/mp4", "video/x-m4v": "video/mp4", mp4: "video/mp4",
  "video/webm": "video/webm", webm: "video/webm", "video/quicktime": "video/quicktime", mov: "video/quicktime",
  "image/jpeg": "image/jpeg", jpg: "image/jpeg", jpeg: "image/jpeg", "image/png": "image/png", png: "image/png", "image/webp": "image/webp", webp: "image/webp",
};

/** The message is written for the person who picked the file. */
export class Refused extends Error {}

export async function fromFile(file: File): Promise<Draft> {
  const type = TYPES[file.type.split(";")[0].toLowerCase()] ?? TYPES[file.name.split(".").pop()?.toLowerCase() ?? ""];
  if (!type) throw new Refused("I can’t open that kind of file. MP3, M4A, WAV, MP4, MOV, JPEG and PNG all work.");
  if (type.startsWith("image/")) {
    if (file.size > LIMITS.imageBytes) throw new Refused("That photo is over 10 MB. A smaller copy will work.");
    return { id: crypto.randomUUID(), kind: "image", type, seconds: 0, peaks: [], blob: file, url: URL.createObjectURL(file), originalSound: false };
  }
  if (file.size > LIMITS.videoBytes) throw new Refused("That file is over 50 MB. A shorter or smaller copy will work.");
  const url = URL.createObjectURL(file);
  try {
    const { seconds, picture } = await measure(url);
    // Some sound files arrive labelled as video.
    const kind = type.startsWith("video/") && picture ? "video" : "audio";
    if (kind === "audio" && file.size > LIMITS.audioBytes) throw new Refused("That recording is over 36 MB. An MP3 or M4A copy will be smaller.");
    if (kind === "audio" && seconds > LIMITS.audioSeconds + ROUNDING) throw new Refused("That recording is over 5 minutes. Send me a shorter part of it.");
    if (kind === "video" && seconds > LIMITS.videoSeconds + ROUNDING) throw new Refused("That video is over a minute. Send me a shorter part of it.");
    const shown = kind === "audio" ? type.replace("video/quicktime", "audio/mp4").replace("video/", "audio/") : type;
    return { id: crypto.randomUUID(), kind, type: shown, seconds, peaks: await peaksOf(file, seconds), blob: file, url, originalSound: true };
  } catch (error) {
    URL.revokeObjectURL(url);
    if (error instanceof Refused) throw error;
    throw new Refused("That file would not open in this browser. Try another copy of it.");
  }
}

function measure(url: string): Promise<{ seconds: number; picture: boolean }> {
  return new Promise((resolve, reject) => {
    const element = document.createElement("video");
    element.preload = "metadata";
    element.muted = true;
    const timer = window.setTimeout(() => reject(new Error("metadata")), 15_000);
    const done = () => {
      if (!Number.isFinite(element.duration)) return; // Wait for the jump below.
      window.clearTimeout(timer);
      resolve({ seconds: element.duration, picture: element.videoWidth > 0 });
      element.removeAttribute("src");
      element.load();
    };
    element.onerror = () => {
      window.clearTimeout(timer);
      reject(new Error("unreadable"));
    };
    element.onloadedmetadata = () => {
      // Files recorded in a browser do not say how long they are until you jump to the end.
      if (Number.isFinite(element.duration)) done();
      else element.currentTime = 1e7;
    };
    element.ondurationchange = () => element.readyState > 0 && done();
    element.src = url;
  });
}

/** Opening a long file needs hundreds of megabytes of memory, so those wait for the server to measure them. */
async function peaksOf(file: Blob, seconds: number): Promise<number[]> {
  if (seconds > 300) return [];
  try {
    const sound = await new OfflineAudioContext(1, 1, 8000).decodeAudioData(await file.arrayBuffer());
    const samples = sound.getChannelData(0);
    const size = Math.max(1, Math.floor(samples.length / 600));
    const levels = Array.from({ length: Math.floor(samples.length / size) }, (_, step) => {
      let sum = 0;
      for (let at = step * size; at < (step + 1) * size; at++) sum += samples[at] ** 2;
      return Math.sqrt(sum / size);
    });
    return squash(levels);
  } catch {
    return []; // A video with no sound.
  }
}

/** Any number of loudness readings as at most 60 steps from 0 to 1, loudest at 1. */
export function squash(levels: number[], most = 60): number[] {
  const count = Math.min(most, levels.length);
  const steps = Array.from({ length: count }, (_, step) =>
    levels.slice(Math.floor((step / count) * levels.length), Math.floor(((step + 1) / count) * levels.length)).reduce((top, level) => Math.max(top, level), 0),
  );
  // A silent clip stays flat instead of having its hiss blown up to full height.
  const top = Math.max(0.02, ...steps);
  return steps.map((step) => Math.round((step / top) * 100) / 100);
}
