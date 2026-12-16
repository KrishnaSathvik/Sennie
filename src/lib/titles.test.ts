import assert from "node:assert/strict";
import { test } from "node:test";
import { shorten, titleOf, type Said } from "./titles.ts";

const said = (more: Partial<Said>): Said => ({ request: "", transcript: "", titles: [], media: false, ...more });

test("a long title is cut between words", () => {
  assert.equal(shorten("Short enough"), "Short enough");
  const cut = shorten("I got back from walking the dog and it started pouring when we were far from home");
  assert.equal(cut, "I got back from walking the dog and it started pouring when…");
  assert.ok(shorten("x".repeat(200)).length <= 61);
});

test("what it was about, then what they wrote, then what they said", () => {
  assert.equal(titleOf([said({ request: "hi" }), said({ titles: ["Clair de Lune"] })]), "Clair de Lune");
  assert.equal(titleOf([said({ request: "how do tides work?" }), said({ transcript: "Something else was said here." })]), "How do tides work?");
});

test("a live call is named by the first thing that says something", () => {
  assert.equal(titleOf([said({ transcript: "Mm-hmm" }), said({ transcript: "...that's all. Um, so I think I want to learn the violin. Maybe" })]), "I think I want to learn the violin");
  assert.equal(titleOf([said({ transcript: "Mm-hmm" }), said({ transcript: "Oh. Yeah?" })]), "Live conversation");
  assert.equal(titleOf([said({ media: true })]), "Something you shared");
  assert.equal(titleOf([]), "Conversation");
});
