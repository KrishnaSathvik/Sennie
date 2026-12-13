import assert from "node:assert/strict";
import { test } from "node:test";
import { centsFrom, pitchOf } from "./pitch-now.ts";

const rate = 44_100;
const tone = (hertz: number, shape: (phase: number) => number) => Float32Array.from({ length: 4096 }, (_, i) => 0.2 * shape((2 * Math.PI * hertz * i) / rate));

test("finds the pitch of plain and rich tones within a few cents", () => {
  for (const hertz of [82.4, 110, 220, 261.63, 440, 987.77]) {
    for (const shape of [Math.sin, (phase: number) => Math.sin(phase) + 0.6 * Math.sin(2 * phase) + 0.4 * Math.sin(3 * phase)]) {
      const found = pitchOf(tone(hertz, shape), rate);
      assert.ok(found && Math.abs(1200 * Math.log2(found / hertz)) < 5, `${hertz} came out as ${found}`);
    }
  }
});

test("says nothing about silence and noise", () => {
  assert.equal(pitchOf(new Float32Array(4096), rate), null);
  let seed = 1;
  const noise = Float32Array.from({ length: 4096 }, () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 0.4);
  assert.equal(pitchOf(noise, rate), null);
});

test("another octave counts as the same note", () => {
  assert.ok(Math.abs(centsFrom(440, 69)) < 0.001);
  assert.ok(Math.abs(centsFrom(220, 69)) < 0.001);
  assert.ok(Math.abs(centsFrom(440 * 2 ** (20 / 1200), 69) - 20) < 0.001);
});
