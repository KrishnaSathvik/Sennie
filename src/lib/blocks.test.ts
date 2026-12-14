import assert from "node:assert/strict";
import { test } from "node:test";
import { blockSchema, clean, describe, numbersIn, stateSchema, type Draft, type Graph, type Music } from "./blocks.ts";
import { formula, readable } from "./formula.ts";
import { expected, isRounded, toAbc, toMidi } from "./score.ts";
import abcjs from "abcjs";

const given = { photos: [] as string[], text: "" };
const good = <T extends Draft>(draft: T) => {
  const result = clean(draft, given);
  assert.ok("block" in result, "problem" in result ? result.problem : "");
  return result.block as T;
};
const bad = (draft: Draft, why?: RegExp, more = given) => {
  const result = clean(draft, more);
  assert.ok("problem" in result, "should have been refused");
  if (why) assert.match(result.problem, why);
};
const piece = (more: Partial<Music> = {}): Music => ({
  type: "music", title: "Two hands", about: "", from_recording: false, tempo: 90, beats: 4, key: "G",
  tracks: [
    { name: "Right hand", instrument: "piano", hand: "right", notes: [[67, 0, 1, 80], [71, 1, 1, 80], [78, 2, 0.5, 80], [77, 2.5, 0.5, 80], [79, 3, 2, 80]] },
    { name: "Left hand", instrument: "piano", hand: "left", notes: [[43, 0, 4, 60], [50, 0, 4, 60], [43, 4, 4, 60]] },
  ],
  chords: [{ beat: 0, name: "G" }], ...more,
});

test("formulas do sums and nothing else", () => {
  const at = (text: string, values: Record<string, number> = {}) => formula(text, Object.keys(values))(values);
  assert.equal(at("2 + 3 * 4"), 14);
  assert.equal(at("-x^2", { x: 3 }), -9);
  assert.equal(at("2x^2 + 3(x + 1)", { x: 2 }), 17);
  assert.equal(at("2^3^2"), 512);
  assert.equal(at("max(1, a, 3)", { a: 7 }), 7);
  assert.ok(Math.abs(at("sin(pi / 2)") - 1) < 1e-9);
  for (const text of ["", "1 +", "constructor", "x.y", "alert(1)", "toString()", "a[0]", "(1", "1; 2", "__proto__", "x = 2", "1 2"]) assert.equal(readable(text, ["x", "a"]), false, text);
  assert.equal(readable("(".repeat(60) + "1" + ")".repeat(60), []), false);
});

test("music is cleaned, sorted and kept inside what can be played", () => {
  const block = good(piece({ tempo: 900, key: "H", chords: [{ beat: 0, name: "Am7" }, { beat: 1, name: "<b>" }] }));
  assert.equal(block.tempo, 240);
  assert.equal(block.key, "C");
  assert.deepEqual(block.chords.map((chord) => chord.name), ["Am7"]);
  const track = (notes: number[][]) => piece({ tracks: [{ name: "A", instrument: "piano", hand: null, notes }] });
  bad(track([]), /no notes/);
  bad(track([[300, 0, 1, 80], [60, 1, 1, 80]]), /cannot be played/);
  assert.equal(good(track(Array.from({ length: 900 }, (_, i) => [60, i / 4, 0.25, 80]))).tracks[0].notes.length, 700);
});

test("each kind refuses what would be wrong or misleading", () => {
  bad({ type: "quiz", title: "Q", questions: [{ question: "Why?", choices: ["a", "b"], answer: 2, why: "" }] }, /no right answer/);
  bad({ type: "quiz", title: "Q", questions: [{ question: "Why?", choices: ["a", "A"], answer: 0, why: "" }] }, /same choice/);
  bad({ type: "frets", title: "C", instrument: "guitar", shapes: [{ name: "C", strings: [null, 3, 2, 0, 1] }] }, /strings/);
  bad({ type: "frets", title: "C", instrument: "guitar", shapes: [{ name: "C", strings: [null, 3, 2, 0, 12, 0] }] }, /too wide/);
  bad({ type: "marks", title: "Look", photo: 2, points: [{ x: 0.5, y: 0.5, text: "here" }] }, /no such photo/);
  bad({ type: "marks", title: "Look", photo: 1, points: [{ x: 5, y: 0.5, text: "here" }] }, /outside/, { photos: ["p"], text: "" });
  bad({ type: "diagram", title: "D", boxes: [{ id: "a", text: "A" }, { id: "b", text: "B" }], arrows: [{ from: "a", to: "c", text: "" }] }, /nowhere/);
  bad({ type: "table", title: "T", columns: ["a", "b"], rows: [["1"]] }, /row/);
  for (const name of ["run.exe", "page.html", "../x.pdf.js", "notes", ".pdf", "a.svg"]) bad({ type: "file", title: "F", name, task: "Make it please" }, /kind of file/);
  assert.equal(good({ type: "file", title: "F", name: "My Plan (1).PDF", task: "Make it please" }).name, "my-plan-1-.pdf");
  bad({ type: "custom", title: "C", about: "", html: "x".repeat(60_001) }, /size/);
});

test("a graph needs formulas that can be read and have answers", () => {
  const graph = (more: Partial<Graph>): Graph => ({
    type: "graph", title: "Saving", about: "", x: { label: "Years", min: 0, max: 10 }, y_label: "Money",
    parameters: [{ name: "r", label: "Rate", unit: "%", value: 5, min: 0, max: 20, step: 0.5 }],
    lines: [{ label: "Total", formula: "100 * (1 + r/100)^x" }], results: [{ label: "Double in", formula: "72 / r", unit: "years" }], ...more,
  });
  good(graph({}));
  bad(graph({ lines: [{ label: "Total", formula: "fetch(x)" }] }), /cannot be read/);
  bad(graph({ results: [{ label: "Bad", formula: "1 / (r - 5)", unit: "" }] }), /without an answer/);
  bad(graph({ lines: [{ label: "None", formula: "sqrt(-1 - x)" }] }), /no points/);
  bad(graph({ lines: [], results: [] }), /nothing to work out/);
});

test("a chart says whether every number was really given", () => {
  const chart = (value: number): Draft => ({ type: "chart", title: "Runs", kind: "bars", unit: "km", from: "What you told me", points: [{ label: "Mon", value: 1200 }, { label: "Tue", value }] });
  const told = { photos: [], text: "I ran 1,200 on Monday and 3.50 on Tuesday" };
  const checked = (value: number) => (clean(chart(value), told) as { block: { checked: boolean } }).block.checked;
  assert.equal(checked(3.5), true);
  assert.equal(checked(4), false);
  assert.deepEqual([...numbersIn("-2 and 1,000.5")], [-2, 1000.5]);
});

test("anything that is not one of our shapes is refused", () => {
  assert.ok("problem" in clean({ type: "script", title: "x" } as unknown as Draft, given));
  assert.equal(blockSchema.safeParse({ type: "checklist", title: "x", items: "no" }).success, false);
  assert.equal(stateSchema.safeParse({ tempo: 60, other: 1 }).success, false);
  assert.equal(stateSchema.safeParse({ data: "x".repeat(2001) }).success, false);
  assert.equal(stateSchema.safeParse({ tempo: 60, loop: [0, 1], muted: [1] }).success, true);
});

test("sheet music reads back as the notes that are played", () => {
  const abc = toAbc(good(piece()));
  const [tune] = abcjs.parseOnly(abc);
  assert.deepEqual(tune.warnings ?? [], []);
  assert.match(abc, /K:G/);
  assert.match(abc, /%%score \{1 2\}/);
  // F sharp is in the key, so only F natural is marked. The last note is held over the bar line.
  assert.match(abc, /"G"G4 B4 f2=f2 g4- \| \ng?|"G"G4 B4 f2=f2 g4- \| g4/);
  assert.match(abc, /\[G,,D,\]16/);
  const flats = toAbc(good(piece({ key: "Eb", tracks: [{ name: "A", instrument: "piano", hand: null, notes: [[63, 0, 1, 80], [64, 1, 1, 80], [63, 2, 1, 80], [66, 3, 1, 80]] }] })));
  assert.match(flats, /E4 =E4 _E4 _G4 \|\]/);
  const guitar = toAbc(good(piece({ key: "C", tracks: [{ name: "Guitar", instrument: "guitar", hand: null, notes: [[40, 0, 4, 80]] }] })));
  assert.match(guitar, /E,16/);
  assert.equal(isRounded(piece()), false);
  assert.equal(isRounded(piece({ tracks: [{ name: "A", instrument: "piano", hand: null, notes: [[60, 1 / 3, 1 / 3, 80]] }] })), true);
});

test("the MIDI file has the right parts, speed and notes", () => {
  const bytes = toMidi(good(piece()), 120);
  const text = String.fromCharCode(...bytes);
  assert.equal(text.slice(0, 4), "MThd");
  assert.equal(text.split("MTrk").length - 1, 3);
  assert.deepEqual([...bytes.slice(22, 29)], [0, 0xff, 0x51, 3, 0x07, 0xa1, 0x20]); // 500,000 millionths of a second a beat
  let at = 14;
  while (at < bytes.length) at += 8 + new DataView(bytes.buffer).getUint32(at + 4);
  assert.equal(at, bytes.length, "every part is as long as it says");
});

test("a try is held only against what they had switched on", () => {
  const block = good(piece());
  assert.equal(expected(block, [], null, 60).length, 8);
  const right = expected(block, [1], [0, 0], 60);
  assert.deepEqual(right.map((note) => note.midi), [67, 71, 78, 77, 79]);
  assert.equal(right[4].startMs, 3000);
  assert.deepEqual(expected(block, [0], [1, 1], 60), [{ startMs: 0, endMs: 4000, midi: 43, level: 1 }]);
});

test("Astra is told what they changed", () => {
  const line = describe({ block: good(piece()), state: { tempo: 60, muted: [1], loop: [0, 1] }, version: 2, finished: false, tries: [{ at: "", turnId: null, right: 81.6, timingMs: null }] });
  assert.match(line, /version 2.*at 90 .*at 60.*Left hand \(off\).*bars 1 to 2.*1 try recorded/);
  assert.doesNotMatch(line, /%/, "a share of the notes is not a grade");
});

test("text that is too long ends after a whole word", () => {
  const made = clean({ type: "checklist", title: "Open the shop", items: ["word ".repeat(80), "Short"] }, { photos: [], text: "" });
  assert.ok("block" in made && made.block.type === "checklist");
  assert.match(made.block.items[0], /^(word )+word…$/);
  assert.ok(made.block.items[0].length <= 240);
  assert.equal(made.block.items[1], "Short");
});
