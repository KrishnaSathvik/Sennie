// Known answers in, measured answers out. Each test prints the error it found; limits sit a little above that.
import assert from "node:assert/strict";
import { existsSync, writeFileSync } from "node:fs";
import { test, type TestContext } from "node:test";
import type { ActivityKind } from "../../src/lib/activities.ts";
import { eligible, formatMetric, METRICS } from "../../src/lib/metrics.ts";
import type { Measurement } from "../../src/lib/types.ts";
import { analyze, type Segment } from "../../worker/analyze.ts";
import { Unmeasurable } from "../../worker/audio.ts";
import { holdAgainst } from "../../worker/notes.ts";
import { fillers, speechNumbers } from "../../worker/speech.ts";
import { ffmpeg, joined, noise, path, place, pluck, quietParts, random, RATE, say, silence, tone, wav } from "./sounds.ts";

const SCALE = [60, 62, 64, 65, 67, 69, 71, 72];
const part = (kind: ActivityKind, startMs: number | null = null, endMs: number | null = null): Segment => ({ kind, startMs, endMs });
const mix = (a: Float32Array, b: Float32Array) => a.map((value, i) => value + (b[i] ?? 0));
const sung = joined(...SCALE.flatMap((midi) => [tone(midi, 0.7), silence(0.05)]));
const played = (times: number[], notes = SCALE) => place(times.at(-1)! + 1, times.map((at, i) => ({ at, sound: pluck(notes[i % notes.length], 0.5) })));
const steady = (count: number, gap: number) => Array.from({ length: count }, (_, i) => 0.3 + i * gap);
const CHORDS = [[48, 55, 60, 64], [45, 52, 57, 60], [41, 53, 57, 60], [43, 50, 55, 59]];
const band = (seconds: number, level: number) =>
  place(seconds, Array.from({ length: seconds * 2 }, (_, i) => CHORDS[(i >> 2) % 4].map((midi) => ({ at: i / 2, sound: pluck(midi, 0.5, level) }))).flat());

async function one(samples: Float32Array | string, kind: ActivityKind, transcript: string | null = null) {
  const { artifacts, measurements } = await analyze(typeof samples === "string" ? samples : wav(samples), [part(kind)], transcript, null);
  return { artifacts, ...read(measurements[0]) };
}
const read = (items: Measurement[]) => ({
  names: items.map((item) => item.metric),
  value: (metric: string) => items.find((item) => item.metric === metric)?.value ?? NaN,
  quality: (metric: string) => items.find((item) => item.metric === metric)?.quality,
});

function near(t: TestContext, what: string, got: number, want: number, within: number) {
  t.diagnostic(`${what}: ${got}, should be ${Math.round(want * 1000) / 1000}, off by ${Math.round(Math.abs(got - want) * 1000) / 1000}`);
  assert.ok(Math.abs(got - want) <= within, `${what}: ${got} is not within ${within} of ${want}`);
}

test("the registry is complete and reads well", () => {
  for (const [id, metric] of Object.entries(METRICS)) assert.ok(metric.id === id && metric.label && metric.method && metric.minimumSamples >= 5, id);
  assert.deepEqual(["C4", "A4", "F♯3", "C-1"], [60, 69, 54, 0].map((midi) => formatMetric("lowest_note", midi)));
  assert.deepEqual(["4.2 s", "1 min", "2 min 5 s"], [4.2, 59.96, 125].map((value) => formatMetric("longest_pause", value)));
  assert.ok(!eligible("singing").some((metric) => metric.id === "speaking_pace"));
  assert.deepEqual(eligible("general_question"), []);
});

test("a sung scale", async (t) => {
  const { value, quality, artifacts } = await one(sung, "singing");
  assert.deepEqual(artifacts.notes!.map((note) => note.midi), SCALE);
  assert.deepEqual([value("lowest_note"), value("highest_note"), value("note_count"), quality("lowest_note")], [60, 72, 8, "valid"]);
  const late = artifacts.notes!.map((note, i) => Math.abs(note.startMs - i * 750));
  near(t, "worst note start in ms", Math.max(...late), 0, 60);
  near(t, "longest note", value("longest_note"), 0.7, 0.06);
  near(t, "steadiness of steady notes in cents", value("pitch_steadiness"), 0, 1);
});

test("pitch across the singing range, in cents", async (t) => {
  let worst = 0;
  for (let midi = 40; midi <= 84; midi += 4) {
    const { artifacts } = await one(tone(midi + 0.3, 1), "singing");
    const heard = artifacts.pitch!.midi.filter((note) => note !== null);
    assert.ok(heard.length > 35, `note ${midi}`);
    worst = Math.max(worst, ...heard.map((note) => Math.abs(note - midi - 0.3) * 100));
  }
  near(t, "worst frame in cents", worst, 0, 5);
});

test("vibrato and drift", async (t) => {
  for (const [rate, cents] of [[4.5, 30], [5.5, 50], [6.5, 80]]) {
    const { value } = await one(tone(64, 3, (at) => cents * Math.sin(2 * Math.PI * rate * at)), "singing");
    near(t, "vibrato rate", value("vibrato_rate"), rate, 0.1);
    assert.equal(value("note_count"), 1);
  }
  const drifting = await one(tone(64, 4, (at) => 30 * Math.sin(2 * Math.PI * at)), "singing");
  // For a sine, 1.4826 times the middle distance from the middle.
  near(t, "drift of 30 cents each way", drifting.value("pitch_steadiness"), 30 * Math.SQRT1_2 * 1.4826, 3);
  assert.ok(!drifting.names.includes("vibrato_rate"));
});

test("singing over music, or no singing at all, never gives a confident number", async (t) => {
  const low = await one(mix(sung, noise(6, 0.1)), "singing");
  assert.deepEqual([low.value("lowest_note"), low.value("highest_note")], [60, 72]);
  for (const level of [0.05, 0.1, 0.2, 0.3]) {
    const { names, quality } = await one(mix(sung, band(6, level)), "singing");
    t.diagnostic(`backing at ${level}: ${names.length > 1 ? quality("lowest_note") : "nothing"}`);
    for (const name of names.slice(1)) assert.equal(quality(name), "unreliable", `${level} ${name}`);
  }
  const chord = mix(mix(tone(60, 4), tone(64, 4)), tone(67, 4));
  for (const sound of [band(6, 0.2), chord, mix(tone(60, 4), tone(67, 4)), noise(5, 0.2), silence(5)]) assert.deepEqual((await one(sound, "singing")).names, ["activity_seconds"]);
});

test("a steady 100 BPM and an uneven one", async (t) => {
  const even = await one(played(steady(24, 0.6)), "instrument_practice");
  near(t, "tempo", even.value("tempo"), 100, 1);
  near(t, "unevenness of an even pulse in percent", even.value("timing_evenness"), 0, 3);
  assert.deepEqual([even.value("note_count"), even.value("lowest_note"), even.value("highest_note")], [24, 60, 72]);
  assert.equal(even.quality("tempo"), "estimated");
  const starts = even.artifacts.notes!.map((note, i) => Math.abs(note.startMs - 300 - i * 600));
  near(t, "worst note start in ms", Math.max(...starts), 0, 25);

  const next = random(3);
  const times = [0.3];
  for (let i = 1; i < 24; i++) times.push(times[i - 1] + 0.6 * (1 + (next() * 2 - 1) * 0.25));
  const gaps = times.slice(1).map((at, i) => at - times[i]);
  const middle = (values: number[]) => [...values].sort((a, b) => a - b)[values.length >> 1];
  const truth = 148.26 * middle(gaps.map((gap) => Math.abs(gap / middle(gaps) - 1)));
  const uneven = await one(played(times), "instrument_practice");
  near(t, "unevenness of an uneven pulse in percent", uneven.value("timing_evenness"), truth, 3);
  assert.notEqual(uneven.quality("tempo"), "estimated");
});

test("a few notes with gaps that jump about have no tempo", async () => {
  const gaps = [0.5, 0.85, 0.35, 1.05, 0.4, 0.8, 0.95];
  const jumpy = await one(played(gaps.reduce((times, gap) => [...times, times.at(-1)! + gap], [0.3])), "instrument_practice");
  assert.notEqual(jumpy.quality("tempo"), "estimated");
});

test("tempo across speeds, and chords", async (t) => {
  for (const bpm of [60, 84, 132, 180]) near(t, `tempo at ${bpm}`, (await one(played(steady(24, 60 / bpm)), "instrument_practice")).value("tempo"), bpm, 1);
  const { artifacts, value } = await one(band(8, 0.2), "instrument_practice");
  near(t, "tempo of chords", value("tempo"), 120, 1);
  const wanted = Array.from({ length: 16 }, (_, i) => CHORDS[(i >> 2) % 4].map((midi) => ({ midi, at: i * 500 }))).flat();
  const found = wanted.filter(({ midi, at }) => artifacts.notes!.some((note) => note.midi === midi && Math.abs(note.startMs - at) <= 50));
  t.diagnostic(`chords: found ${found.length} of ${wanted.length} notes, ${artifacts.notes!.length - found.length} extra`);
  assert.ok(found.length >= wanted.length * 0.9 && artifacts.notes!.length - found.length <= wanted.length * 0.15);
});

test("a try is never blamed for what the app missed", async (t) => {
  const melody = Array.from({ length: 24 }, (_, i) => SCALE[(i * 3) % 8]);
  const written = melody.map((midi, i) => ({ midi, startMs: i * 600, endMs: i * 600 + 500, level: 1 }));
  const held = async (samples: Float32Array, against = written) => holdAgainst((await one(samples, "instrument_practice")).artifacts.notes!, against)!;
  const stop = (at: number[]) => at.map((time, i) => (i >= 10 ? time + 1.4 : time));
  const takes = { even: steady(24, 0.6), slower: steady(24, 0.8), "with a stop": stop(steady(24, 0.6)), "speeding up": steady(24, 0.6).map((time, i) => time - i * i * 0.005) };
  for (const [name, times] of Object.entries(takes)) {
    const right = await held(played(times, melody));
    t.diagnostic(`${name}: made out ${right.madeOut} of ${right.written}, usually ${Math.round(right.deviationMs!)} ms early or late`);
    assert.deepEqual(right.different, [], name);
    assert.ok(right.madeOut >= 22, name);
  }
  assert.ok((await held(played(takes["with a stop"], melody))).deviationMs! < 40, "one stop does not make every note late");
  const slips = await held(played(takes["with a stop"], melody.map((midi, i) => (i === 4 || i === 15 ? midi + 1 : midi))));
  assert.deepEqual(slips.different.map((item) => item.startMs), [4 * 600, 15 * 600]);
  // Hands an octave apart: the app misses many notes of a perfect take, and says nothing is wrong.
  const both = [...written, ...written.map((note) => ({ ...note, midi: note.midi - 12 }))];
  const octaves = await held(place(16, melody.flatMap((midi, i) => [midi, midi - 12].map((each) => ({ at: 0.3 + i * 0.6, sound: pluck(each, 0.5) })))), both);
  t.diagnostic(`octaves: made out ${octaves.madeOut} of ${octaves.written}`);
  assert.deepEqual(octaves.different, []);
  assert.equal(holdAgainst([], written), null);
});

test("gaps between notes are not loud and quiet playing", async (t) => {
  const times = [0.3, 0.8, 1.9, 2.4, 3.6, 4.1, 5.4, 6.0, 6.5, 7.7];
  const same = await one(played(times), "instrument_practice");
  near(t, "the same strength with gaps, in dB", same.value("dynamics"), 0, 3);
  const soft = await one(place(9, times.map((at, i) => ({ at, sound: pluck(SCALE[i % 8], 0.5, i % 2 ? 0.3 : 0.1) }))), "instrument_practice");
  near(t, "every other note 9.5 dB softer", soft.value("dynamics"), 9.5, 3);
});

test("against a reference", async (t) => {
  const melody = Array.from({ length: 24 }, (_, i) => SCALE[(i * 3) % 8]);
  const reference = (await one(played(steady(24, 0.6), melody), "instrument_practice")).artifacts.notes!;
  const compare = async (samples: Float32Array, kind: ActivityKind = "instrument_practice", against = reference) =>
    read((await analyze(wav(samples), [{ ...part(kind), reference: against }], null, null)).measurements[0]);

  const slower = await compare(played(steady(24, 0.75), melody));
  near(t, "same notes, slower: accuracy", slower.value("note_accuracy"), 100, 0);
  near(t, "same notes, slower: timing in ms", slower.value("timing_deviation"), 0, 15);
  const wrong = melody.map((midi, i) => (i % 6 === 5 ? midi + 1 : midi));
  near(t, "4 of 24 wrong: accuracy", (await compare(played(steady(24, 0.6), wrong))).value("note_accuracy"), (20 / 24) * 100, 1);
  const shifted = steady(24, 0.6).map((at, i) => at + (i % 2 ? 0.08 : 0));
  near(t, "every other note 80 ms late: timing in ms", (await compare(played(shifted, melody))).value("timing_deviation"), 40, 10);

  const song = (await one(sung, "singing")).artifacts.notes!;
  const higher = joined(...SCALE.flatMap((midi) => [tone(midi + 3, 0.7), silence(0.05)]));
  near(t, "sung three semitones up: accuracy", (await compare(higher, "singing", song)).value("note_accuracy"), 100, 0);
});

const FIRST = "Good morning everyone and thank you for coming today. I want to tell you about the small garden we planted last spring.";
const SECOND = "It started with three tomato plants and a lot of hope.";
const WORDS = 33;
const speaks = { skip: !existsSync("/usr/bin/say") && "needs macOS say" };

test("speech with a known word count and pause", speaks, async (t) => {
  const spoken = say(`${FIRST} [[slnc 1500]] ${SECOND}`);
  const [pause] = quietParts(spoken, 0.5);
  const seconds = spoken.length / RATE;
  const { value, artifacts } = await one(joined(silence(1), spoken, silence(1)), "speaking_practice", `${FIRST} ${SECOND}`);
  near(t, "speaking pace", value("speaking_pace"), (WORDS / seconds) * 60, 3);
  near(t, "pace without pauses", value("articulation_rate"), (WORDS / (seconds - pause)) * 60, 10);
  near(t, "seconds speaking", value("speech_seconds"), seconds - pause, 0.35);
  assert.equal(value("pause_count"), 1);
  near(t, "longest pause", value("longest_pause"), pause, 0.1);
  assert.equal(value("filler_words"), 0);
  assert.ok(artifacts.speech!.every(([start, end]) => start >= 900 && end <= (seconds + 1.1) * 1000));
});

test("music never counts as speaking", speaks, async (t) => {
  const spoken = say(`${FIRST} ${SECOND}`);
  const edge = Math.round((spoken.length / RATE + 0.5) * 1000);
  const recording = wav(joined(spoken, silence(0.5), band(12, 0.2)));
  const text = `${FIRST} ${SECOND}`;

  const unlabelled = read((await analyze(recording, [part("personal_conversation")], text, null)).measurements[0]);
  near(t, "speech then music, nobody said which is which", unlabelled.value("speech_seconds"), spoken.length / RATE, 0.5);
  const both = await analyze(recording, [part("personal_conversation", 0, edge), part("instrument_practice", edge)], text, null);
  near(t, "speech then music, in two parts", read(both.measurements[0]).value("speech_seconds"), spoken.length / RATE, 0.5);
  assert.ok(both.artifacts.speech!.every(([, end]) => end <= edge));
  assert.ok(both.artifacts.notes!.every((note) => note.startMs >= edge - 20));
  assert.ok(read(both.measurements[0]).names.includes("speaking_pace"));

  // Sung words could be in the transcript, so no pace is better than a wrong one.
  const song = await analyze(wav(joined(spoken, silence(0.5), sung)), [part("personal_conversation", 0, edge), part("singing", edge)], text, null);
  assert.ok(!read(song.measurements[0]).names.includes("speaking_pace"));
  assert.equal(read(song.measurements[1]).value("note_count"), 8);

  assert.deepEqual((await one(spoken, "instrument_practice")).names, ["activity_seconds"]);
  for (const name of ["lowest_note", "longest_note"]) assert.notEqual((await one(spoken, "singing")).quality(name), "valid");
});

test("filler words", () => {
  assert.equal(fillers("Um, so, uh, I erm went. Ummm."), 4);
  assert.equal(fillers("The umbrella, her summer drum, uh-huh, and hmm"), 0);
  const count = (text: string, language: string | null) => speechNumbers([[0, 5000]], [], text, language).find((item) => item.metric === "filler_words")?.value;
  assert.equal(count("um I went to the shop", null), 1);
  assert.equal(count("wir treffen uns um acht", null), undefined);
  assert.equal(count("um homem e um cão", "pt"), undefined);
});

test("silence and noise", async () => {
  const quiet = await one(silence(5), "speaking_practice", "");
  assert.deepEqual(quiet.names, ["activity_seconds"]);
  assert.ok(quiet.artifacts.peaks!.length === 60 && quiet.artifacts.peaks!.every((peak) => peak === 0));
  for (const kind of ["speaking_practice", "instrument_practice", "music_creation"] as const) assert.deepEqual((await one(noise(5, 0.2), kind, "")).names, ["activity_seconds"]);
});

test("files that cannot be read say so", async () => {
  const [empty, broken, list] = [path("mp4"), path("mp4"), path("m3u8")];
  writeFileSync(empty, "");
  writeFileSync(broken, Buffer.from(noise(1, 1).buffer));
  // ffmpeg would open whatever this points at.
  writeFileSync(list, `#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXTINF:6,\n${wav(sung)}\n#EXT-X-ENDLIST\n`);
  for (const file of [empty, broken, list]) await assert.rejects(analyze(file, [part("singing")], null, 5), Unmeasurable);
});

test("video with sound, video without, and other formats", async (t) => {
  const picture = ["-f", "lavfi", "-i", "color=c=black:s=64x64:r=10:d=6"];
  const sound = wav(sung);
  const film = await one(ffmpeg("mp4", ...picture, "-i", sound, "-c:a", "aac", "-shortest"), "singing");
  assert.deepEqual(film.artifacts.notes!.map((note) => note.midi), SCALE);
  const mute = await one(ffmpeg("mp4", ...picture), "physical_activity");
  near(t, "silent video seconds", mute.value("activity_seconds"), 6, 0.1);
  assert.deepEqual(mute.artifacts, {});
  for (const ending of ["webm", "m4a", "mp3", "ogg"]) assert.deepEqual((await one(ffmpeg(ending, "-i", sound), "singing")).artifacts.notes!.map((note) => note.midi), SCALE, ending);
  // What a browser records: no length written in the file.
  const live = ffmpeg("webm", "-i", sound, "-live", "1");
  near(t, "webm with no length", (await one(live, "singing")).value("activity_seconds"), 6, 0.1);
});
