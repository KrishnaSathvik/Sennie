import assert from "node:assert/strict";
import { test } from "node:test";
import { Exchanges, voiced, type Exchange, type Piece } from "./exchanges.ts";

const you = (text: string, start: number, end = start + 200): Piece => ({ who: "you", text, start, end });
const lilt = (text: string, start: number, end = start + 200): Piece => ({ who: "lilt", text, start, end });
function run(pieces: Piece[], from?: { you: number; lilt: number }): Exchange[] {
  const done: Exchange[] = [];
  const talk = new Exchanges((one) => done.push(one), from);
  pieces.forEach((piece) => talk.add(piece));
  talk.finish();
  return done;
}

test("what they said and the answer to it are one message", () => {
  assert.deepEqual(run([you("Hello", 0), you(" there.", 200), lilt("Hi!", 900), you("How are", 3000), you(" you?", 3200), lilt("Good.", 4000)]), [
    { you: "Hello there.", lilt: "Hi!" },
    { you: "How are you?", lilt: "Good." },
  ]);
});

test("a listening word in the middle of a sentence does not cut it in two", () => {
  assert.deepEqual(run([you("So I went", 0), lilt("Mm-hm.", 300), you(" to the sea.", 700), lilt("Lovely.", 2000)]), [{ you: "So I went to the sea.", lilt: "Lovely." }]);
});

test("the end of a sentence that is written down late does not cost the answer its first words", () => {
  assert.deepEqual(run([you("It poured", 0, 400), lilt("Oh no", 600), you(".", 700, 720), lilt(", poor you.", 900)]), [{ you: "It poured.", lilt: "Oh no, poor you." }]);
  assert.deepEqual(run([you("It poured", 0, 400), lilt("Oh no, that sounds awful", 600), you(" today", 400, 590)]), [{ you: "It poured today", lilt: "Oh no, that sounds awful" }]);
});

test("a short answer is still an answer when they speak again later", () => {
  assert.deepEqual(run([you("Are you there?", 0), lilt("Yes.", 500), you("Good.", 4000)]), [
    { you: "Are you there?", lilt: "Yes." },
    { you: "Good.", lilt: "" },
  ]);
});

test("pieces that come again after a new connection are counted once", () => {
  assert.deepEqual(run([you("Old.", 1000), lilt("Also old.", 1500), you("New.", 5000)], { you: 1200, lilt: 1700 }), [{ you: "New.", lilt: "" }]);
});

test("what is left of a listening word does not begin the answer", () => {
  assert.deepEqual(run([you("A hard", 0), lilt("Mhm", 300), you(" week", 400), lilt(" That sounds heavy.", 1500)]), [{ you: "A hard week", lilt: "That sounds heavy." }]);
  assert.equal(voiced(". That"), "That");
});

test("an answer that begins during their last word keeps its first word", () => {
  assert.deepEqual(run([you("As far as you can", 0, 1000), lilt("Oh", 1000, 1150), you(" get.", 1050, 1300), lilt(" no.", 1250), lilt(" Classic timing.", 1500)]), [{ you: "As far as you can get.", lilt: "Oh no. Classic timing." }]);
  assert.deepEqual(run([you("In my", 0, 1000), lilt("[ch", 1000, 1150), you(" ears .I know", 1050, 1300), lilt("uckle] Mud!", 1250)]), [{ you: "In my ears. I know", lilt: "Mud!" }]);
});

test("sounds the voice writes down are not part of what it said", () => {
  assert.deepEqual(run([you("Hello", 0), lilt("[lip", 900), lilt(" smack] Hi", 1100), lilt(" there. [laughs]", 1300)]), [{ you: "Hello", lilt: "Hi there." }]);
  assert.equal(voiced("Hi [lau"), "Hi ");
});

test("silence makes no message", () => {
  assert.deepEqual(run([]), []);
  assert.deepEqual(run([you("  ", 0)]), []);
});
