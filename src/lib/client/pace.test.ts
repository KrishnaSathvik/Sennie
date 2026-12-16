import assert from "node:assert/strict";
import { test } from "node:test";
import { Pace } from "./pace.ts";

test("the first word shows at once and the others follow in order", () => {
  const starts = new Pace().upTo(5, 1000);
  assert.equal(starts[0], 1000);
  assert.deepEqual(starts, [...starts].sort((a, b) => a - b));
});

test("no word waits longer than 0.4 seconds after it arrived, however many come at once", () => {
  const pace = new Pace();
  for (const [words, now] of [[60, 1000], [200, 1010], [201, 1020], [500, 1030]]) assert.ok(Math.max(...pace.upTo(words, now)) <= now + 400);
});

test("words that were given a moment keep it when more arrive", () => {
  const pace = new Pace();
  const before = pace.upTo(10, 1000);
  assert.deepEqual(pace.upTo(30, 1100).slice(0, 10), before);
});

test("once the reply is whole, the rest shows within 0.15 seconds and what is there stays", () => {
  const pace = new Pace();
  const before = pace.upTo(12, 1000);
  pace.hurry(1050);
  const after = pace.upTo(12, 1050);
  assert.ok(Math.max(...after) <= 1200);
  assert.deepEqual(after.slice(0, 2), before.slice(0, 2));
});
