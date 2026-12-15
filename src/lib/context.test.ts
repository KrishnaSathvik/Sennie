import assert from "node:assert/strict";
import { test } from "node:test";
import { pickOlder, type Older } from "./context.ts";

/** A long talk: what it began with, then filler about other things, with a few messages put in at given places. */
function talk(start: string, length: number, put: Record<number, string> = {}): Older[] {
  const filler = ["how was your weekend", "the weather turned cold today", "I had coffee with a friend", "work was busy again", "thanks, that helps"];
  return Array.from({ length }, (_, index) => ({
    id: `m${index}`,
    you: index === 0 ? start : (put[index] ?? `${filler[index % filler.length]} ${index}`),
    lilt: index === 0 ? "Let's start there." : "Okay.",
  }));
}
const ids = (picked: Older[]) => picked.map((item) => item.id);
const size = (picked: Older[]) => picked.reduce((sum, item) => sum + item.you.length + item.lilt.length, 0);

test("music practice: 50 messages later, the piece and the bars they started with are still there", () => {
  const older = talk("I'm learning Clair de lune on the piano, bars 1 to 8, the left hand is uneven", 44, { 20: "the arpeggio in bar 5 keeps rushing" });
  const picked = pickOlder(older, "can you listen to bar 5 again, is the arpeggio still rushing?");
  assert.equal(picked[0].id, "m0");
  assert.ok(ids(picked).includes("m20"));
  assert.ok(picked.length <= 6);
});

test("language learning: a word from long ago comes back when it is asked about", () => {
  const older = talk("Help me practise Spanish for my trip to Sevilla, mostly ordering food", 40, { 12: "how do I say 'the check, please' in Spanish? la cuenta?", 30: "I keep forgetting the word for spoon" });
  const picked = pickOlder(older, "what was the word for spoon again?");
  assert.deepEqual([picked[0].id, ids(picked).includes("m30")], ["m0", true]);
});

test("a painting: what they said they were making stays, with the part they are asking about", () => {
  const older = talk("I'm painting a lake at dusk in watercolour, the sky is the hard part", 50, { 8: "the reflections in the water look muddy" });
  const picked = pickOlder(older, "I tried again, are the reflections less muddy now?");
  assert.ok(ids(picked).includes("m0") && ids(picked).includes("m8"));
});

test("what they asked of Sennie is kept, even when nothing in it matches now", () => {
  const older = talk("Let's work on my cover letter", 40, { 5: "please always keep answers short, I read on my phone", 18: "actually my name is Sam, not Samuel" });
  const picked = pickOlder(older, "here is the second paragraph");
  assert.ok(ids(picked).includes("m5") && ids(picked).includes("m18"), JSON.stringify(ids(picked)));
});

test("a correction is kept: the newest of them first", () => {
  const older = talk("Plan a five-day trip to Lisbon", 30, { 3: "no, it's six days, not five", 25: "instead of a hotel, an apartment" });
  assert.ok(["m3", "m25"].every((id) => ids(pickOlder(older, "and the third day?")).includes(id)));
});

test("something Sennie made long ago, by its name", () => {
  const older = talk("Make me a practice plan for scales", 40, { 9: "the quiz on the bass clef was good, make it harder" });
  assert.ok(ids(pickOlder(older, "can we do the bass clef quiz again")).includes("m9"));
});

test("bounded: never more than six, never more than about 3,200 characters, each shortened, oldest first and no repeats", () => {
  const long = "piano ".repeat(400);
  const older = Array.from({ length: 200 }, (_, index) => ({ id: `m${index}`, you: `${long}${index}`, lilt: long }));
  const picked = pickOlder(older, "piano");
  assert.ok(picked.length <= 6 && size(picked) <= 3200, `${picked.length} ${size(picked)}`);
  assert.ok(picked.every((item) => item.you.length <= 320 && item.lilt.length <= 240));
  assert.deepEqual(ids(picked), [...new Set(ids(picked))].sort((a, b) => Number(a.slice(1)) - Number(b.slice(1))));
});

test("a short talk adds nothing, and an unrelated message only brings how it began", () => {
  assert.deepEqual(pickOlder([], "anything"), []);
  assert.deepEqual(ids(pickOlder(talk("I want to learn to juggle", 20), "zebra")), ["m0"]);
});
