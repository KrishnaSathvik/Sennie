"use client";

import type { Instrument, Music } from "@/lib/blocks";
import { barsIn, beatsIn } from "@/lib/score";
import { silence, takeFloor } from "@/lib/client/one-sound";
import { wakeAudio } from "@/lib/client/voice";

/** Plays what Sennie wrote. The piano is recorded, the rest is made from simple waves. Nothing here asks a server for anything but the piano. */

const PIANO: [number, string][] = [
  [21, "A0"], [36, "C2"], [42, "Fs2"], [48, "C3"], [54, "Fs3"], [60, "C4"], [66, "Fs4"], [72, "C5"], [78, "Fs5"], [84, "C6"], [90, "Fs6"], [96, "C7"],
];
const samples = new Map<number, AudioBuffer>();
let loading: Promise<void> | null = null;

/** Only the piano needs loading, and only once. Without it, a plain tone stands in. */
export function ready(audio: BaseAudioContext, instruments: Instrument[]): Promise<void> {
  if (!instruments.includes("piano") || samples.size === PIANO.length) return Promise.resolve();
  return (loading ??= Promise.all(
    PIANO.map(async ([midi, name]) => {
      const response = await fetch(`/piano/${name}.mp3`);
      if (!response.ok) throw new Error(`piano ${response.status}`);
      samples.set(midi, await audio.decodeAudioData(await response.arrayBuffer()));
    }),
  )
    .then(() => {})
    .catch((error) => console.error("piano", error))
    .finally(() => (loading = null)));
}

const hertz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

type Shape = { wave: OscillatorType; attack: number; fade: number; hold: number; bright: number; gain: number };
/** How each made sound begins, fades and rings. */
const SHAPES: Record<Exclude<Instrument, "drums">, Shape> = {
  piano: { wave: "triangle", attack: 0.005, fade: 1.2, hold: 0, bright: 6, gain: 0.5 },
  electric_piano: { wave: "sine", attack: 0.006, fade: 1.6, hold: 0.1, bright: 4, gain: 0.5 },
  guitar: { wave: "sawtooth", attack: 0.004, fade: 0.9, hold: 0, bright: 5, gain: 0.3 },
  bass: { wave: "triangle", attack: 0.008, fade: 1.4, hold: 0.15, bright: 3, gain: 0.7 },
  strings: { wave: "sawtooth", attack: 0.14, fade: 0.4, hold: 0.8, bright: 3, gain: 0.2 },
  flute: { wave: "sine", attack: 0.06, fade: 0.2, hold: 0.9, bright: 3, gain: 0.45 },
  synth: { wave: "square", attack: 0.01, fade: 0.3, hold: 0.6, bright: 4, gain: 0.18 },
};

type Stop = (at: number) => void;

/** One note. Works the same for the speakers and for a file. Times are in seconds on the context's clock. */
export function sound(audio: BaseAudioContext, out: AudioNode, instrument: Instrument, midi: number, at: number, seconds: number, loud: number): Stop {
  const strength = (loud / 127) ** 1.4;
  if (instrument === "drums") return drum(audio, out, midi, at, strength);
  const volume = audio.createGain();
  volume.connect(out);
  const ends = at + seconds;
  const sources: AudioScheduledSourceNode[] = [];
  if (instrument === "piano" && samples.size === PIANO.length) {
    const [root] = PIANO.reduce((near, item) => (Math.abs(item[0] - midi) < Math.abs(near[0] - midi) ? item : near));
    const source = audio.createBufferSource();
    source.buffer = samples.get(root)!;
    source.playbackRate.value = 2 ** ((midi - root) / 12);
    source.connect(volume);
    volume.gain.setValueAtTime(strength * 1.5, at);
    volume.gain.setValueAtTime(strength * 1.5, ends);
    volume.gain.setTargetAtTime(0, ends, 0.12);
    source.start(at);
    source.stop(ends + 0.8);
    sources.push(source);
  } else {
    const shape = SHAPES[instrument];
    const top = strength * shape.gain;
    const tone = audio.createBiquadFilter();
    tone.type = "lowpass";
    tone.frequency.value = Math.min(12_000, hertz(midi) * shape.bright);
    tone.connect(volume);
    volume.gain.setValueAtTime(0, at);
    volume.gain.linearRampToValueAtTime(top, at + shape.attack);
    volume.gain.setTargetAtTime(top * shape.hold, at + shape.attack, shape.fade / 2);
    volume.gain.setTargetAtTime(0, Math.max(ends, at + shape.attack), 0.06);
    const wave = audio.createOscillator();
    wave.type = shape.wave;
    wave.frequency.value = hertz(midi);
    wave.connect(tone);
    wave.start(at);
    wave.stop(ends + 0.5);
    sources.push(wave);
  }
  return (now) => {
    volume.gain.cancelScheduledValues(now);
    volume.gain.setTargetAtTime(0, now, 0.02);
    sources.forEach((source) => source.stop(now + 0.15));
  };
}

const noises = new WeakMap<BaseAudioContext, AudioBuffer>();
function noise(audio: BaseAudioContext): AudioBuffer {
  let found = noises.get(audio);
  if (!found) {
    found = audio.createBuffer(1, audio.sampleRate / 2, audio.sampleRate);
    const data = found.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    noises.set(audio, found);
  }
  return found;
}

/** General MIDI numbers: low drums are a falling tone, snares and cymbals are noise. */
function drum(audio: BaseAudioContext, out: AudioNode, midi: number, at: number, strength: number): Stop {
  const volume = audio.createGain();
  volume.connect(out);
  const kick = midi <= 36;
  const tom = [41, 43, 45, 47, 48, 50].includes(midi);
  const long = [46, 49, 51, 52, 55, 57, 59].includes(midi) ? 0.5 : midi === 38 || midi === 40 || midi === 39 ? 0.18 : kick || tom ? 0.3 : 0.06;
  volume.gain.setValueAtTime(strength * (kick ? 1 : 0.5), at);
  volume.gain.exponentialRampToValueAtTime(0.001, at + long);
  let source: AudioScheduledSourceNode;
  if (kick || tom) {
    const wave = audio.createOscillator();
    const high = kick ? 130 : hertz(midi) * 1.2;
    wave.frequency.setValueAtTime(high, at);
    wave.frequency.exponentialRampToValueAtTime(high / 3, at + 0.12);
    wave.connect(volume);
    source = wave;
  } else {
    const hiss = audio.createBufferSource();
    hiss.buffer = noise(audio);
    const tone = audio.createBiquadFilter();
    tone.type = midi === 38 || midi === 40 || midi === 39 ? "bandpass" : "highpass";
    tone.frequency.value = tone.type === "bandpass" ? 1800 : 7000;
    hiss.connect(tone).connect(volume);
    source = hiss;
  }
  source.start(at);
  source.stop(at + long + 0.05);
  return (now) => volume.gain.setTargetAtTime(0, now, 0.01);
}

function click(audio: BaseAudioContext, out: AudioNode, at: number, first: boolean): Stop {
  const wave = audio.createOscillator();
  const volume = audio.createGain();
  wave.frequency.value = first ? 1500 : 1000;
  volume.gain.setValueAtTime(0.25, at);
  volume.gain.exponentialRampToValueAtTime(0.001, at + 0.05);
  wave.connect(volume).connect(out);
  wave.start(at);
  wave.stop(at + 0.06);
  return () => {};
}

export type Plan = { tempo: number; muted: number[]; loop: [number, number] | null; from?: number; countIn?: boolean; silent?: boolean };

/** A little compression, so several parts at once do not crackle. */
function mixer(audio: BaseAudioContext): AudioNode {
  const volume = audio.createGain();
  volume.gain.value = 0.8;
  const press = audio.createDynamicsCompressor();
  volume.connect(press).connect(audio.destination);
  return volume;
}

const AHEAD = 0.25;
let playing: Performance | null = null;

/** One thing plays at a time. */
export function hush(): void {
  playing?.stop();
}

/** One run through a piece. Sounds are set a quarter of a second ahead, so a busy page does not make it stumble. */
export class Performance {
  private stops: { until: number; stop: Stop }[] = [];
  private timer = 0;
  private notes: { part: number; midi: number; start: number; length: number; loud: number }[];
  private next = 0;
  /** When the present pass began on the sound clock, and the beat it began at. */
  private pass: { at: number; beat: number };
  private readonly low: number;
  private readonly high: number;
  private done = false;

  private constructor(
    private audio: AudioContext,
    private out: AudioNode,
    private block: Music,
    private plan: Plan,
    private ended: () => void,
  ) {
    const { loop } = plan;
    this.low = loop ? loop[0] * block.beats : 0;
    this.high = loop ? Math.min((loop[1] + 1) * block.beats, barsIn(block) * block.beats) : Math.max(beatsIn(block), 1);
    const from = Math.min(Math.max(plan.from ?? this.low, this.low), this.high - 0.01);
    this.notes = block.tracks
      .flatMap((track, part) => (plan.muted.includes(part) || plan.silent ? [] : track.notes.map(([midi, start, length, loud]) => ({ part, midi, start, length, loud }))))
      .filter((note) => note.start >= this.low && note.start < this.high)
      .sort((a, b) => a.start - b.start);
    const wait = plan.countIn ? block.beats * this.beat : 0;
    const begins = audio.currentTime + 0.12;
    if (plan.countIn) for (let i = 0; i < block.beats; i++) click(audio, out, begins + i * this.beat, i === 0);
    this.pass = { at: begins + wait, beat: from };
    this.next = this.notes.findIndex((note) => note.start >= from);
    if (this.next < 0) this.next = this.notes.length;
    this.timer = window.setInterval(() => this.fill(), 60);
    this.fill();
  }

  static async start(block: Music, plan: Plan, ended: () => void): Promise<Performance> {
    // The count before a try is meant to be heard while the microphone is open.
    if (plan.silent) hush();
    else silence();
    const audio = await wakeAudio();
    await ready(audio, block.tracks.map((track) => track.instrument));
    hush();
    playing = new Performance(audio, mixer(audio), block, plan, ended);
    if (!plan.silent && !takeFloor(hush)) hush();
    return playing ?? Promise.reject(new Error("something is being recorded"));
  }

  private get beat() {
    return 60 / this.plan.tempo;
  }

  private fill() {
    const now = this.audio.currentTime;
    this.stops = this.stops.filter((item) => item.until > now);
    for (;;) {
      const note = this.notes[this.next];
      const end = this.pass.at + (this.high - this.pass.beat) * this.beat;
      if (note) {
        const at = this.pass.at + (note.start - this.pass.beat) * this.beat;
        if (at > now + AHEAD) return;
        this.next++;
        const instrument = this.block.tracks[note.part].instrument;
        const seconds = note.length * this.beat;
        const stop = sound(this.audio, this.out, instrument, note.midi, Math.max(at, now), seconds, note.loud);
        this.stops.push({ until: at + seconds + 1, stop });
      } else if (this.plan.loop) {
        if (end > now + AHEAD) return;
        this.pass = { at: end, beat: this.low };
        this.next = 0;
        if (this.notes.length === 0) return;
      } else {
        if (now > end + 0.3) this.finish();
        return;
      }
    }
  }

  /** The beat being heard now. Before the first one it is negative by as much as is left of the count-in. */
  position(): number {
    const beats = (this.audio.currentTime - this.pass.at) / this.beat;
    const at = this.pass.beat + beats;
    // A new pass is set up slightly before the old one is over.
    if (beats < 0 && this.plan.loop && this.pass.beat === this.low && !this.plan.countIn) return Math.max(this.low, this.high + beats);
    return Math.min(at, this.high);
  }

  private finish() {
    this.end();
    this.ended();
  }

  private end() {
    if (this.done) return;
    this.done = true;
    window.clearInterval(this.timer);
    if (playing === this) playing = null;
  }

  /** Goes quiet now, and says so to whoever started it. */
  stop() {
    if (this.done) return;
    const now = this.audio.currentTime;
    this.stops.forEach((item) => item.stop(now));
    this.finish();
  }
}

/** One note or chord, for keys and strings someone taps. */
export async function strike(instrument: Instrument, notes: number[], apart = 0, seconds = 1.6): Promise<void> {
  const audio = await wakeAudio();
  await ready(audio, [instrument]);
  const out = mixer(audio);
  notes.forEach((midi, index) => sound(audio, out, instrument, midi, audio.currentTime + 0.02 + index * apart, seconds, 88));
}

/** The whole piece as a WAV file, at the speed and with the parts they chose. */
export async function toWav(block: Music, plan: Plan): Promise<Blob> {
  const beat = 60 / plan.tempo;
  const seconds = beatsIn(block) * beat + 1.2;
  const rate = 44_100;
  const audio = new OfflineAudioContext(1, Math.ceil(seconds * rate), rate);
  await ready(audio, block.tracks.map((track) => track.instrument));
  const out = mixer(audio);
  block.tracks.forEach((track, part) => {
    if (plan.muted.includes(part)) return;
    for (const [midi, start, length, loud] of track.notes) sound(audio, out, track.instrument, midi, start * beat, length * beat, loud);
  });
  const data = (await audio.startRendering()).getChannelData(0);
  const view = new DataView(new ArrayBuffer(44 + data.length * 2));
  const text = (at: number, value: string) => [...value].forEach((char, index) => view.setUint8(at + index, char.charCodeAt(0)));
  text(0, "RIFF");
  view.setUint32(4, 36 + data.length * 2, true);
  text(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, "data");
  view.setUint32(40, data.length * 2, true);
  data.forEach((value, index) => view.setInt16(44 + index * 2, Math.max(-1, Math.min(1, value)) * 32_767, true));
  return new Blob([view], { type: "audio/wav" });
}

/** Saves something made on this device. */
export function saveFile(data: Blob, name: string): void {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(data);
  link.download = name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}
export const fileName = (title: string, ending: string) => `${title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 50) || "sennie"}.${ending}`;
