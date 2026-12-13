import type { Music } from "./blocks.ts";

/** Turns a piece into sheet music (ABC) and a MIDI file. Both are worked out from the same notes that are played. */

/** What each open string sounds, lowest string first. */
export const STRINGS = { guitar: [40, 45, 50, 55, 59, 64], bass: [28, 33, 38, 43], ukulele: [67, 60, 64, 69] } as const;

export const beatsIn = (block: Music): number => Math.max(...block.tracks.flatMap((track) => track.notes.map(([, start, length]) => start + length)));
export const barsIn = (block: Music): number => Math.max(1, Math.ceil((beatsIn(block) - 0.01) / block.beats));

const LETTERS = ["C", "D", "E", "F", "G", "A", "B"];
const STEPS: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const SHARPS = ["F", "C", "G", "D", "A", "E", "B"];
const MAJOR: Record<string, number> = { C: 0, G: 1, D: 2, A: 3, E: 4, B: 5, "F#": 6, "C#": 7, F: -1, Bb: -2, Eb: -3, Ab: -4, Db: -5, Gb: -6, Cb: -7 };
const MINOR: Record<string, number> = { A: 0, E: 1, B: 2, "F#": 3, "C#": 4, "G#": 5, "D#": 6, "A#": 7, D: -1, G: -2, C: -3, F: -4, Bb: -5, Eb: -6, Ab: -7 };

/** How many sharps a key has, or flats as a minus. Unknown keys count as C. */
export const sharpsIn = (key: string): number => (key.endsWith("m") ? MINOR[key.slice(0, -1)] : MAJOR[key]) ?? 0;

/** A name people know, such as F#4. */
export function noteName(midi: number, flats = false): string {
  const names = flats ? ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"] : ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
  return `${names[((midi % 12) + 12) % 12]}${Math.floor(midi / 12) - 1}`;
}

/** Sixteenths. Finer timing is played but not written. */
const UNIT = 4;
const LENGTHS = [16, 12, 8, 6, 4, 3, 2, 1];

export const isRounded = (block: Music): boolean =>
  block.tracks.some((track) => track.instrument !== "drums" && track.notes.some(([, start]) => Math.abs(start * UNIT - Math.round(start * UNIT)) > 0.05));

/** Which parts can be written down, by their place in the piece. */
export const written = (block: Music): number[] => block.tracks.flatMap((track, index) => (track.instrument === "drums" ? [] : [index]));

export function toAbc(block: Music, parts: number[] = written(block), barsInLine = 4): string {
  const key = sharpsIn(block.key);
  const name = key === 0 && block.key !== "Am" ? "C" : block.key;
  const bar = block.beats * UNIT;
  const bars = barsIn(block);
  const left = parts.findIndex((part) => block.tracks[part].hand === "left");
  const right = parts.findIndex((part) => block.tracks[part].hand === "right");
  const order = left >= 0 && right >= 0 ? `%%score {${right + 1} ${left + 1}}${parts.map((_, at) => (at === left || at === right ? "" : ` ${at + 1}`)).join("")}\n` : "";
  // Two hands need no names: the brace says it, and a phone has no room to spare.
  const named = parts.length > 1 && !(parts.length === 2 && order);
  const head = `X:1\nM:${block.beats}/4\nL:1/16\nQ:1/4=${block.tempo}\n${order}K:${name}\n`;
  return head + parts.map((part, at) => voice(block, part, at, bar, bars, key, barsInLine, named)).join("");
}

function voice(block: Music, part: number, at: number, bar: number, bars: number, key: number, barsInLine: number, named: boolean): string {
  const track = block.tracks[part];
  // Guitar and bass are written an octave above how they sound.
  const up = track.instrument === "guitar" || track.instrument === "bass" ? 12 : 0;
  const groups = new Map<number, { end: number; pitches: Set<number> }>();
  for (const [midi, start, length] of track.notes) {
    const from = Math.round(start * UNIT);
    const group = groups.get(from) ?? { end: 0, pitches: new Set() };
    group.end = Math.max(group.end, from + Math.max(1, Math.round(length * UNIT)));
    group.pitches.add(midi + up);
    groups.set(from, group);
  }
  const starts = [...groups.keys()].sort((a, b) => a - b);
  const middle = track.notes.reduce((sum, [midi]) => sum + midi + up, 0) / track.notes.length;
  const chords = at === 0 ? new Map(block.chords.map((chord) => [Math.round(chord.beat * UNIT), chord.name])) : new Map<number, string>();

  const out: string[] = [];
  let altered = new Map<string, number>();
  let now = 0;
  const put = (pitches: number[] | null, until: number) => {
    let first = true;
    while (now < until) {
      const room = Math.min(until - now, bar - (now % bar));
      // Stop at the next beat unless starting on one, so beats stay easy to see.
      const beat = now % UNIT === 0 ? room : Math.min(room, UNIT - (now % UNIT));
      const size = LENGTHS.find((length) => length <= beat)!;
      const chord = first && chords.get(now) ? `"${chords.get(now)}"` : "";
      const end = now + size;
      if (pitches === null) out.push(`${chord}z${size}`);
      else {
        const body = pitches.map((midi) => spell(midi, key, altered)).join("");
        out.push(`${chord}${pitches.length > 1 ? `[${body}]` : body}${size}${end < until ? "-" : ""}`);
      }
      now = end;
      first = false;
      if (now % bar === 0) {
        out.push(" | ");
        altered = new Map();
        if ((now / bar) % barsInLine === 0) out.push("\n");
      } else if (now % UNIT === 0) out.push(" ");
    }
  };
  starts.forEach((start, index) => {
    put(null, start);
    const next = starts[index + 1] ?? Infinity;
    put([...groups.get(start)!.pitches].sort((a, b) => a - b), Math.min(next, groups.get(start)!.end));
  });
  put(null, bars * bar);
  const clean = track.name.replace(/["\\\n%]/g, "");
  return `V:${at + 1} clef=${(track.hand === "left" && middle < 64) || middle < 57 ? "bass" : "treble"}${named ? ` name="${clean}"` : ""}\n${out.join("").trim()}]\n`.replace(/\|\s*\]\n$/, "|]\n");
}

/** One note in ABC. Writes a sharp, flat or natural only when the key and this bar do not already say so. */
function spell(midi: number, key: number, altered: Map<string, number>): string {
  const flats = key < 0;
  const inKey = (letter: string) => (key > 0 && SHARPS.indexOf(letter) < key ? 1 : key < 0 && SHARPS.indexOf(letter) >= 7 + key ? -1 : 0);
  const options = LETTERS.flatMap((letter) => [-1, 0, 1].filter((change) => (STEPS[letter] + change - midi) % 12 === 0).map((change) => ({ letter, change })));
  const cost = ({ letter, change }: { letter: string; change: number }) => (inKey(letter) === change ? 0 : change === 0 ? 1 : change === (flats ? -1 : 1) ? 2 : 3);
  const { letter, change } = options.reduce((best, option) => (cost(option) < cost(best) ? option : best));
  const octave = Math.round((midi - change - STEPS[letter]) / 12) - 1;
  const place = `${letter}${octave}`;
  const said = altered.get(place) ?? inKey(letter);
  altered.set(place, change);
  const mark = said === change ? "" : change === 1 ? "^" : change === -1 ? "_" : "=";
  return mark + (octave >= 5 ? letter.toLowerCase() + "'".repeat(octave - 5) : letter + ",".repeat(4 - octave));
}

// MIDI file ---------------------------------------------------------------------

const PROGRAMS: Record<string, number> = { piano: 0, electric_piano: 4, guitar: 24, bass: 33, strings: 48, flute: 73, synth: 81, drums: 0 };
const TICKS = 480;

export function toMidi(block: Music, tempo = block.tempo, parts = block.tracks.map((_, index) => index)): Uint8Array<ArrayBuffer> {
  const latin = (value: string) => [...value].map((char) => (char.charCodeAt(0) < 128 ? char.charCodeAt(0) : 63));
  const beat = Math.round(60_000_000 / tempo);
  const chunks = [
    track([
      [0, [0xff, 0x51, 3, (beat >> 16) & 255, (beat >> 8) & 255, beat & 255]],
      [0, [0xff, 0x58, 4, block.beats, 2, 24, 8]],
    ]),
  ];
  for (const [at, part] of parts.entries()) {
    const { name, instrument, notes } = block.tracks[part];
    const channel = instrument === "drums" ? 9 : at >= 9 ? at + 1 : at;
    const events: [number, number[]][] = [
      [0, [0xff, 0x03, name.length, ...latin(name)]],
      [0, [0xc0 | channel, PROGRAMS[instrument]]],
    ];
    for (const [midi, start, length, loud] of notes) {
      events.push([Math.round(start * TICKS), [0x90 | channel, midi, loud]], [Math.round((start + length) * TICKS), [0x80 | channel, midi, 0]]);
    }
    chunks.push(track(events));
  }
  return new Uint8Array([...latin("MThd"), 0, 0, 0, 6, 0, 1, 0, chunks.length, TICKS >> 8, TICKS & 255, ...chunks.flat()]);
}

function track(events: [number, number[]][]): number[] {
  // At the same moment, a note ends before the next one begins.
  const order = (bytes: number[]) => (bytes[0] >= 0xc0 ? 0 : bytes[0] < 0x90 ? 1 : 2);
  events.sort((a, b) => a[0] - b[0] || order(a[1]) - order(b[1]));
  const body: number[] = [];
  let now = 0;
  for (const [at, bytes] of events) {
    let wait = at - now;
    const length = [wait & 127];
    while ((wait >>= 7) > 0) length.unshift((wait & 127) | 128);
    body.push(...length, ...bytes);
    now = at;
  }
  body.push(0, 0xff, 0x2f, 0);
  const size = body.length;
  return [0x4d, 0x54, 0x72, 0x6b, (size >> 24) & 255, (size >> 16) & 255, (size >> 8) & 255, size & 255, ...body];
}

/** The notes someone should have played, in milliseconds, for holding a try against. */
export function expected(block: Music, muted: number[], loop: [number, number] | null | undefined, tempo: number): { startMs: number; endMs: number; midi: number; level: number }[] {
  const from = loop ? loop[0] * block.beats : 0;
  const to = loop ? (loop[1] + 1) * block.beats : Infinity;
  const ms = (beat: number) => Math.round(((beat - from) * 60_000) / tempo);
  return block.tracks
    .filter((track, index) => !muted.includes(index) && track.instrument !== "drums")
    .flatMap((track) => track.notes.filter(([, start]) => start >= from && start < to))
    .map(([midi, start, length]) => ({ startMs: ms(start), endMs: ms(start + length), midi, level: 1 }))
    .sort((a, b) => a.startMs - b.startMs || a.midi - b.midi);
}
