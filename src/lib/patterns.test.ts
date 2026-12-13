import assert from "node:assert/strict";
import { test } from "node:test";
import { localMoment, validZone } from "./dates.ts";
import { buildPatterns, type PatternTurn } from "./patterns.ts";

let next = 0;
const turn = (day: string, lightness: number, more: Partial<PatternTurn> = {}): PatternTurn => ({
  id: `t${next++}`, day, hour: 9, seconds: 30, lightness, topics: [], mismatch: null, ...more,
});
const today = "2026-12-12"; // a Saturday

test("the week covers exactly the last seven days", () => {
  const p = buildPatterns([turn("2026-12-05", 4), turn("2026-12-06", 1), turn(today, 3)], today);
  assert.equal(p.ranges.week.talks, 2);
  assert.equal(p.ranges.month.talks, 3);
  assert.deepEqual(p.days.map((d) => d.label).join(""), "SMTWTFS");
  assert.equal(p.bestDay, "Saturday");
  assert.equal(p.days[1].height, null);
});

test("a topic needs two talks before it is shown, and plays its clearest moment", () => {
  const trip = { name: "the trip", effect: "lifts" as const };
  const once = { name: "the move", effect: "weighs" as const };
  const bright = turn(today, 4, { topics: [trip] });
  const p = buildPatterns([turn(today, 2, { topics: [trip, once] }), bright], today);
  assert.deepEqual(p.ranges.week.lifts, [{ name: "The trip", amount: 100, turnId: bright.id, startAt: 0 }]);
  assert.deepEqual(p.ranges.week.weighs, []);
});

test("no best day when days tie or there is only one", () => {
  assert.equal(buildPatterns([turn(today, 3)], today).bestDay, null);
  assert.equal(buildPatterns([turn(today, 3), turn("2026-12-11", 3)], today).bestDay, null);
});

test("the headline names the day things changed", () => {
  const p = buildPatterns([turn("2026-12-07", 1), turn("2026-12-08", 1), turn("2026-12-10", 3), turn("2026-12-11", 4)], today);
  assert.equal(p.ranges.week.headline, "You sounded heavier at first, and lighter since Thursday.");
});

test("the calendar is lightest at 0 and starts on Monday", () => {
  const p = buildPatterns([turn("2026-12-01", 4), turn("2026-12-02", 0)], today);
  assert.equal(p.month.lead, 1);
  assert.equal(p.month.days.length, 31);
  assert.deepEqual(p.month.days.slice(0, 3).map((d) => d.level), [0, 4, null]);
});

test("a mismatch never starts past the end of its clip", () => {
  const p = buildPatterns([turn(today, 1, { hour: 22, mismatch: { quote: "I'm fine", note: "n", atSeconds: 90 } })], today);
  assert.equal(p.ranges.week.mismatches[0].startAt, 29);
  assert.equal(p.ranges.week.mismatches[0].when, "Saturday night");
});

test("days follow the person's clock", () => {
  const at = new Date("2026-12-13T05:30:00Z");
  assert.deepEqual(localMoment("America/Chicago", at), { day: "2026-12-12", hour: 23 });
  assert.deepEqual(localMoment("UTC", new Date("2026-12-13T00:10:00Z")), { day: "2026-12-13", hour: 0 });
  assert.equal(validZone("Nope/Zone"), "UTC");
});
