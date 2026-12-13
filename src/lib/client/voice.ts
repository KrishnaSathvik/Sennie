"use client";

/** One audio context for the mic, Lilt's voice and the shape. Phones only allow it after a tap. */
let context: AudioContext | null = null;

export async function wakeAudio(): Promise<AudioContext> {
  context ??= new AudioContext();
  if (context.state !== "running") await context.resume();
  return context;
}

function meter(analyser: AnalyserNode): () => number {
  const samples = new Float32Array(analyser.fftSize);
  let level = 0;
  return () => {
    analyser.getFloatTimeDomainData(samples);
    const loudness = Math.sqrt(samples.reduce((sum, value) => sum + value * value, 0) / samples.length);
    // The square root keeps a quiet voice visible. Rise fast, fall slowly.
    const target = Math.min(1, Math.sqrt(loudness * 3));
    level += (target - level) * (target > level ? 0.45 : 0.12);
    return level;
  };
}

export type Clip = { blob: Blob; seconds: number };

export type Recording = { level: () => number; stop: () => Promise<Clip>; cancel: () => void };

// MP4 first: every phone can play it back. Older Chrome and Firefox only record WebM.
const TYPES = ["audio/mp4;codecs=mp4a.40.2", "audio/mp4", "audio/webm;codecs=opus", "audio/webm"];

export async function record(): Promise<Recording> {
  const audio = await wakeAudio();
  const stream = await navigator.mediaDevices.getUserMedia({
    // No levelling or noise removal: a quiet voice and the room are part of what Lilt hears.
    audio: { echoCancellation: true, autoGainControl: false, noiseSuppression: false },
  });
  const release = () => stream.getTracks().forEach((track) => track.stop());
  try {
    await softTone(audio);
    const source = audio.createMediaStreamSource(stream);
    const analyser = audio.createAnalyser();
    source.connect(analyser);

    // 48 kbps keeps five minutes under 2 MB.
    const recorder = new MediaRecorder(stream, {
      mimeType: TYPES.find((type) => MediaRecorder.isTypeSupported(type)),
      audioBitsPerSecond: 48_000,
    });
    const parts: Blob[] = [];
    recorder.ondataavailable = (event) => parts.push(event.data);
    const stopped = new Promise<void>((resolve) => recorder.addEventListener("stop", () => resolve()));
    recorder.start(1000);
    const started = performance.now();
    const finish = async () => {
      if (recorder.state !== "inactive") recorder.stop();
      await stopped;
      release();
      source.disconnect();
    };
    return {
      level: meter(analyser),
      async stop() {
        const seconds = (performance.now() - started) / 1000;
        await finish();
        return { blob: new Blob(parts, { type: recorder.mimeType }), seconds };
      },
      cancel: () => void finish(),
    };
  } catch (error) {
    release();
    throw error;
  }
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
  private stopped = false;
  readonly level: () => number;

  constructor(private audio: AudioContext) {
    this.analyser = audio.createAnalyser();
    this.analyser.connect(audio.destination);
    this.level = meter(this.analyser);
  }

  play(data: ArrayBuffer, onStart?: () => void): Promise<void> {
    const decoded = this.audio.decodeAudioData(data);
    decoded.catch(() => {}); // Surfaces through the queue below.
    this.queue = this.queue.then(async () => {
      const buffer = await decoded;
      if (this.stopped) return;
      onStart?.();
      await new Promise<void>((resolve) => {
        const source = this.audio.createBufferSource();
        source.buffer = buffer;
        source.connect(this.analyser);
        source.onended = () => resolve();
        this.current = source;
        source.start();
      });
    });
    return this.queue;
  }

  stop() {
    this.stopped = true;
    this.current?.stop();
    this.analyser.disconnect();
  }
}
