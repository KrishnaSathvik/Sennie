"use client";

import { squash } from "@/lib/client/media-file";
import { holdQuiet, takeFloor } from "@/lib/client/one-sound";
import { BREATH, readingTime, spokenPart } from "@/lib/pacing";

/** One audio context for the mic, Lilt's voice and the shape. Phones only allow it after a tap. */
let context: AudioContext | null = null;

export async function wakeAudio(): Promise<AudioContext> {
  context ??= new AudioContext();
  if (context.state !== "running") await context.resume();
  return context;
}

function loudness(analyser: AnalyserNode): number {
  const samples = new Float32Array(analyser.fftSize);
  analyser.getFloatTimeDomainData(samples);
  return Math.sqrt(samples.reduce((sum, value) => sum + value * value, 0) / samples.length);
}

function meter(analyser: AnalyserNode): () => number {
  let level = 0;
  return () => {
    // The square root keeps a quiet voice visible. Rise fast, fall slowly.
    const target = Math.min(1, Math.sqrt(loudness(analyser) * 3));
    level += (target - level) * (target > level ? 0.45 : 0.12);
    return level;
  };
}

export type Clip = { blob: Blob; seconds: number; peaks: number[] };
export type Recording = { level: () => number; note: string | null; stop: () => Promise<Clip>; cancel: () => void };

// MP4 first: every phone can play it back. Older Chrome and Firefox only record WebM.
const SOUND = ["audio/mp4;codecs=mp4a.40.2", "audio/mp4", "audio/webm;codecs=opus", "audio/webm"];
const FILM = ["video/mp4;codecs=avc1.42E01E,mp4a.40.2", "video/mp4", "video/webm;codecs=vp8,opus", "video/webm"];

/** Original sound is for music: the browser is asked to change nothing. */
export const soundWanted = (original: boolean): MediaTrackConstraints =>
  // No levelling or noise removal either way: a quiet voice and the room are part of what Lilt hears.
  ({ echoCancellation: !original, autoGainControl: false, noiseSuppression: false });

/** What the browser did with the request, when it was not what was asked for. */
function soundGiven(stream: MediaStream, original: boolean): string | null {
  const given = stream.getAudioTracks()[0]?.getSettings();
  if (!original || !given) return null;
  const changes = [
    given.echoCancellation && "echo removal",
    given.noiseSuppression && "noise removal",
    given.autoGainControl && "volume levelling",
  ].filter(Boolean);
  if (changes.length > 0) return `This browser kept ${changes.join(" and ")} on, so music may sound a little different.`;
  const known = [given.echoCancellation, given.noiseSuppression, given.autoGainControl].every((value) => value === false);
  return known ? null : "This browser can’t confirm that the original sound was kept.";
}

export async function record(original: boolean): Promise<Recording> {
  const resume = holdQuiet();
  let stream: MediaStream | null = null;
  try {
    const audio = await wakeAudio();
    stream = await navigator.mediaDevices.getUserMedia({ audio: soundWanted(original) });
    await softTone(audio);
    // 48 kbps is plenty for a voice. Music gets more.
    return capture(audio, stream, resume, { types: SOUND, original, audioBitsPerSecond: original ? 160_000 : 48_000 });
  } catch (error) {
    if (stream) release(stream);
    resume();
    throw error;
  }
}

/** Films what the camera preview is already showing. */
export async function film(stream: MediaStream, original: boolean, onFull: () => void): Promise<Recording> {
  const resume = holdQuiet();
  try {
    return capture(await wakeAudio(), stream, resume, { types: FILM, original, audioBitsPerSecond: 128_000, videoBitsPerSecond: 1_000_000, onFull });
  } catch (error) {
    resume();
    throw error;
  }
}

const FULL = 48 * 1024 * 1024;

export const release = (stream: MediaStream) => stream.getTracks().forEach((track) => track.stop());

function capture(
  audio: AudioContext,
  stream: MediaStream,
  done: () => void,
  options: { types: string[]; original: boolean; audioBitsPerSecond: number; videoBitsPerSecond?: number; onFull?: () => void },
): Recording {
  const source = audio.createMediaStreamSource(stream);
  const analyser = audio.createAnalyser();
  analyser.fftSize = 4096; // Wide enough that reading it ten times a second misses little.
  source.connect(analyser);

  const recorder = new MediaRecorder(stream, {
    mimeType: options.types.find((type) => MediaRecorder.isTypeSupported(type)),
    audioBitsPerSecond: options.audioBitsPerSecond,
    videoBitsPerSecond: options.videoBitsPerSecond,
  });
  const parts: Blob[] = [];
  let size = 0;
  recorder.ondataavailable = (event) => {
    parts.push(event.data);
    size += event.data.size;
    if (size > FULL) options.onFull?.();
  };
  const stopped = new Promise<void>((resolve) => recorder.addEventListener("stop", () => resolve()));
  recorder.start(1000);
  const started = performance.now();
  const levels: number[] = [];
  const listening = window.setInterval(() => levels.push(loudness(analyser)), 100);
  const finish = async () => {
    window.clearInterval(listening);
    if (recorder.state !== "inactive") recorder.stop();
    await stopped;
    release(stream);
    source.disconnect();
    done();
  };
  return {
    level: meter(analyser),
    note: soundGiven(stream, options.original),
    async stop() {
      const seconds = (performance.now() - started) / 1000;
      await finish();
      return { blob: new Blob(parts, { type: recorder.mimeType.split(";")[0] }), seconds, peaks: squash(levels) };
    },
    cancel: () => void finish(),
  };
}

function softTone(audio: AudioContext): Promise<void> {
  const tone = audio.createOscillator();
  const volume = audio.createGain();
  const now = audio.currentTime;
  tone.frequency.value = 520;
  volume.gain.setValueAtTime(0, now);
  volume.gain.linearRampToValueAtTime(0.06, now + 0.03);
  volume.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);
  tone.connect(volume).connect(audio.destination);
  tone.start(now);
  tone.stop(now + 0.2);
  // Wait for it to finish so it is not in the recording.
  return new Promise((resolve) => (tone.onended = () => resolve()));
}

/** Plays Lilt's voice in the order the pieces arrive. */
export class Speaker {
  private analyser: AnalyserNode;
  private queue: Promise<void> = Promise.resolve();
  private current: AudioBufferSourceNode | null = null;
  stopped = false;
  readonly level: () => number;

  constructor(private audio: AudioContext, private onStop?: () => void) {
    this.analyser = audio.createAnalyser();
    this.analyser.connect(audio.destination);
    this.level = meter(this.analyser);
  }

  /** Seconds on the clock the caption times are written in. */
  now = () => this.audio.currentTime;

  /**
   * Plays one piece after the ones before it, with the same breath between them. A piece without sound, or one that
   * cannot be played, is shown long enough to read. It never stops the pieces after it.
   */
  play(data: ArrayBuffer | null, text: string, onStart?: (sound: AudioBuffer | null, at: number) => void): Promise<void> {
    const decoded = data ? this.audio.decodeAudioData(data).catch((error) => (console.error("voice", String(error)), null)) : Promise.resolve(null);
    this.queue = this.queue.then(async () => {
      const buffer = await decoded;
      if (this.stopped) return;
      if (!buffer) {
        if (!text) return;
        onStart?.(null, this.audio.currentTime);
        return this.rest(readingTime(text));
      }
      // While they record something, this is read instead of heard.
      if (!takeFloor(this.stop)) {
        onStart?.(null, this.audio.currentTime);
        return this.rest(readingTime(text));
      }
      const { from, to } = spokenPart(buffer.getChannelData(0), buffer.sampleRate);
      onStart?.(buffer, this.audio.currentTime - from);
      await new Promise<void>((resolve) => {
        const source = this.audio.createBufferSource();
        source.buffer = buffer;
        source.connect(this.analyser);
        source.onended = () => resolve();
        this.current = source;
        source.start(0, from, to - from);
      });
      if (!this.stopped) await this.rest(BREATH);
    });
    return this.queue;
  }

  private rest = (seconds: number) => new Promise<void>((resolve) => window.setTimeout(resolve, seconds * 1000));

  stop = () => {
    if (this.stopped) return;
    this.stopped = true;
    this.current?.stop();
    this.analyser.disconnect();
    this.onStop?.();
  };
}

/** When each word begins, in seconds: its share of the letters, laid over only the parts of the sound that are not silent. Without sound they all show at once. */
export function wordTimes(words: string[], sound: AudioBuffer | null): number[] {
  if (!sound) return words.map(() => 0);
  const samples = sound.getChannelData(0);
  const size = Math.round(sound.sampleRate / 50);
  const voiced: number[] = [];
  for (let at = 0; at < samples.length; at += size) {
    let top = 0;
    for (let i = at; i < Math.min(at + size, samples.length); i++) top = Math.max(top, Math.abs(samples[i]));
    if (top > 0.02) voiced.push(at / sound.sampleRate);
  }
  const letters = words.reduce((sum, word) => sum + word.length, 0);
  let before = 0;
  return words.map((word) => {
    const share = before / letters;
    before += word.length;
    return voiced.length > 0 ? voiced[Math.floor(share * voiced.length)] : share * sound.duration;
  });
}
