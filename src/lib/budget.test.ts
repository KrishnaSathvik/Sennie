import assert from "node:assert/strict";
import { test } from "node:test";
import { astraCost, astraMost, costOf, MEDIA_SECONDS, OverLimit, Purse, voiceMost } from "./budget.ts";
import { Refused } from "./refused.ts";

const report = (microUsd: number) => ({ service: "x", input: 1, output: 1, microUsd });

/** A day with this much left. */
function day(left: number, held = 0) {
  const asked: number[] = [];
  return { asked, purse: new Purse(held, async (total) => (asked.push(total), total <= left)) };
}

test("the most is held back before the call, and the real cost counts after", async () => {
  const { asked, purse } = day(1000);
  await purse.pay("a", 600, async (spent) => spent(report(50)));
  await purse.pay("a", 900, async (spent) => spent(report(20)));
  assert.deepEqual(asked, [600, 950]);
  assert.equal(purse.total(), 70);
});
test("what is already held is not asked for again", async () => {
  const { asked, purse } = day(1000, 700);
  await purse.pay("a", 600, async (spent) => spent(report(50)));
  assert.deepEqual(asked, []);
});
test("a call that does not fit is never made", async () => {
  const { purse } = day(500);
  let made = false;
  await assert.rejects(purse.pay("a", 600, async () => void (made = true)), OverLimit);
  assert.equal(made, false);
  assert.equal(purse.total(), 0);
});
test("calls at the same time are held back together", async () => {
  const { purse } = day(1000);
  const slow = purse.pay("a", 600, async (spent) => (await new Promise((done) => setTimeout(done, 20)), spent(report(10))));
  await assert.rejects(purse.pay("b", 600, async () => {}), OverLimit);
  await slow;
  await purse.pay("b", 600, async (spent) => spent(report(10)));
  assert.equal(purse.total(), 20);
});
test("a cost nobody reported counts in full, also when the call broke off", async () => {
  const { purse } = day(10_000);
  await assert.rejects(purse.pay("a", 600, async () => Promise.reject(new Error("timed out"))), /timed out/);
  await purse.pay("a", 100, async () => {});
  assert.equal(purse.total(), 700);
  assert.match(purse.spent[0].service, /not reported/);
});
test("a call the service refused costs nothing", async () => {
  const { purse } = day(10_000);
  await assert.rejects(purse.pay("a", 600, async () => Promise.reject(new Refused("a", 400, "no"))), Refused);
  assert.equal(purse.total(), 0);
  assert.equal(purse.spent.length, 0);
});
test("the longest things that can be sent still fit in a person's day", () => {
  const text = 19_500 + 3500; // The instructions and the shape of an answer.
  for (const kind of ["audio", "video"] as const) {
    const seconds = MEDIA_SECONDS[kind];
    assert.ok(costOf({ fixed: text, free: 12_000, media: [{ kind, seconds }], most: astraMost("listen", seconds) }) < 450_000, kind);
  }
});
test("more bytes, sound, pictures and words to write all cost more", () => {
  const plain = costOf({ fixed: 3000, free: 200, media: [], most: 1000 });
  assert.equal(plain, (1000 + 100) * 10 + 1000 * 40);
  assert.ok(costOf({ fixed: 3000, free: 200, media: [{ kind: "image", seconds: 0 }], most: 1000 }) >= plain + 30_000);
  assert.ok(costOf({ fixed: 3000, free: 200, media: [{ kind: "audio", seconds: 60 }], most: 1000 }) >= plain + 12_000);
});
test("enough room to say something slowly, and never more than the service takes", () => {
  assert.ok(voiceMost("Hello there, how are you today?") > 31 * 1.6);
  assert.equal(voiceMost("x".repeat(9000)), 4096);
});
test("an answer costs what each part of it costs: new, read back from the cache, and written to it", () => {
  const usage = (details: object | null, input = 1000) => astraCost({ input_tokens: input, output_tokens: 100, input_tokens_details: details });
  assert.equal(usage({ cached_tokens: 0, cache_write_tokens: 0 }), 12_000);
  assert.equal(usage({ cached_tokens: 0, cache_write_tokens: 1000 }), 14_000);
  assert.equal(usage({ cached_tokens: 600, cache_write_tokens: 300 }), 600 * 0.4 + 3000 + 800 + 4000);
  assert.equal(usage(null), 14_000); // Nothing said about the cache: the dearest it can be.
  assert.equal(usage({ cached_tokens: 600 }), 600 * 0.4 + 4000 + 4000);
  assert.equal(usage({ cached_tokens: 0, cache_write_tokens: 300_000 }, 300_000), 300_000 * 20 + 6000);
});
test("what is held back covers the dearest an answer can cost", () => {
  for (const tokens of [100, 10_000, 100_000]) assert.ok(costOf({ fixed: 0, free: tokens * 2, media: [], most: 100 }) >= astraCost({ input_tokens: tokens, output_tokens: 100, input_tokens_details: { cache_write_tokens: tokens } }));
});
