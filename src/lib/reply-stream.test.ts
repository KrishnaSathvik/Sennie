import assert from "node:assert/strict";
import { test } from "node:test";
import { firstSentence, readStringField } from "./reply-stream.ts";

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
