import assert from "node:assert/strict";
import { test } from "node:test";
import type { Block } from "./blocks.ts";
import { practiceIn, type MadeRecord } from "./practice.ts";

const quiz: Block = { type: "quiz", title: "Notes", questions: [{ question: "a", choices: ["1", "2"], answer: 0, why: "" }, { question: "b", choices: ["1", "2"], answer: 1, why: "" }] };
const list: Block = { type: "table", title: "Table", columns: ["a"], rows: [["b"]] };
const item = (more: Partial<MadeRecord>): MadeRecord => ({
  root: "r", version: 1, block: quiz, state: {}, used: false, finished: false, conversationId: "c", day: "2026-12-10", usedDay: null, finishedDay: null, tries: [], ...more,
});
const week = (records: MadeRecord[], measured = true) => practiceIn(records, "2026-12-07", "2026-12-13", measured);

test("made, used and finished are counted apart", () => {
  const view = week([item({ root: "a" }), item({ root: "b", usedDay: "2026-12-11" }), item({ root: "c", usedDay: "2026-12-11", finishedDay: "2026-12-12", state: { answers: [0, 0] } }), item({ root: "d", block: list })])!;
  assert.deepEqual([view.made, view.used, view.finished], [4, 2, 1]);
  assert.deepEqual(view.items.map((each) => each.status).sort(), ["", "1 of 2 right", "Not opened yet", "Started"]);
});

test("versions of one thing are one thing, with all its tries", () => {
  const view = week([
    item({ version: 2, day: "2026-12-12", conversationId: "new" }),
    item({ day: "2026-11-01", tries: [{ day: "2026-11-02", at: "2026-11-02", right: 10 }, { day: "2026-12-11", at: "2026-12-11", right: 60 }] }),
  ])!;
  assert.equal(view.items.length, 1);
  assert.equal(view.items[0].conversationId, "new");
  assert.deepEqual(view.items[0].tries.map((each) => each.right), [60]);
  assert.equal(view.used, 1);
});

test("another week is empty, and tries are left out when measuring is off", () => {
  assert.equal(practiceIn([item({})], "2026-11-01", "2026-11-07", true), null);
  const old = item({ day: "2026-11-01", tries: [{ day: "2026-12-11", at: "2026-12-11", right: 60 }] });
  assert.equal(week([old], false), null);
});
