import assert from "node:assert/strict";
import { test } from "node:test";
import { addressIn, firstSentence, heardPart, passages, readStringField, speakable } from "./reply-stream.ts";

test("every prefix of a reply decodes to a prefix of the reply", () => {
  const reply = 'She said "no".\nThat’s \\ hard 😔 café. What now?';
  for (const json of [
    JSON.stringify({ delivery: "soft", reply, transcript: "x" }),
    `{"delivery": "soft", "reply": "a\\u00e9\\u2019b", "transcript": "x"}`,
  ]) {
    const full = JSON.parse(json).reply;
    for (let i = 0; i <= json.length; i++) {
      const got = readStringField(json.slice(0, i), "reply");
      if (!got) continue;
      assert.ok(full.startsWith(got.value));
      if (got.done) assert.equal(got.value, full);
    }
    assert.equal(readStringField(json, "reply")?.done, true);
  }
});

test("a sentence is only taken once something follows it", () => {
  assert.equal(firstSentence("You don't sound fine."), null);
  assert.equal(firstSentence("You don't sound fine. What"), "You don't sound fine.");
  assert.equal(firstSentence("Oh. You got the job! When"), "Oh. You got the job!");
});

test("only words are spoken", () => {
  assert.equal(speakable("## Try **this** 🎉:\n- first (https://a.co/x)\n2. `second`"), "Try this:\nfirst\nsecond");
  for (const plain of ["1969. That was the year.", "Is 5 * 3 the same as 3 * 5?", "Café, naïve, Don't.", "She said “no”…"]) assert.equal(speakable(plain), plain);
});

test("a reply is cut where they stopped it", () => {
  assert.equal(heardPart("One two three.", null), "One two three.");
  assert.equal(heardPart("One two three.", 3), "One two three.");
  assert.match(heardPart("One two three.", 2), /^One two… \(they stopped you/);
  assert.match(heardPart("One two three.", 0), /before you said anything/);
});

test("only a public web address they typed can be opened", () => {
  assert.equal(addressIn("look at https://example.com/a?b=1, please"), "https://example.com/a?b=1");
  for (const no of ["no link", "http://localhost:3000", "http://127.0.0.1/x", "http://[::1]/", "https://me:pass@example.com", "http://db.internal/x", "file:///etc/passwd"]) assert.equal(addressIn(no), null, no);
});

test("a long reply is spoken in passages that lose nothing and never break a sentence", () => {
  const reply = `I'm worried about you. ${"Please call someone you trust right now, and ask them to stay. ".repeat(8)}It costs 3.5 dollars. “Are you safe?” You don't have to face this alone.`;
  const parts = passages(reply, 130);
  assert.equal(parts.join(""), reply);
  assert.ok(parts.length >= 3 && parts.every((part) => part.length <= 130 && /[.!?]["”]?\s*$/.test(part)));
  assert.deepEqual(passages("One short line.", 130), ["One short line."]);
  assert.deepEqual(passages("Call him now. You're not alone. Stay.", 0), ["Call him now. ", "You're not alone. ", "Stay."]);
});
