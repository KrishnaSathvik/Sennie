import assert from "node:assert/strict";
import { test } from "node:test";
import { readingTime, spokenPart } from "./pacing.ts";

const sound = (lead: number, voice: number, tail: number) => Float32Array.from({ length: (lead + voice + tail) * 1000 }, (_, i) => (i >= lead * 1000 && i < (lead + voice) * 1000 ? 0.3 : 0.001));

test("only the silence around the words goes", () => {
  const { from, to } = spokenPart(sound(0.5, 2, 1), 1000);
  assert.ok(Math.abs(from - 0.44) < 0.002 && Math.abs(to - 2.56) < 0.002, `${from} ${to}`);
  assert.deepEqual(spokenPart(sound(0, 1, 0), 1000), { from: 0, to: 1 });
  assert.deepEqual(spokenPart(new Float32Array(500), 1000), { from: 0, to: 0.5 });
});

test("unsaid words stay long enough to read", () => {
  assert.equal(readingTime("No."), 1.5);
  assert.ok(readingTime("Please put some distance between yourself and the pills right now.") > 4);
});
