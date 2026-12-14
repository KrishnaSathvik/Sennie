import assert from "node:assert/strict";
import { test } from "node:test";
import { noteWords, sameNote } from "./same-note.ts";

const same = (a: string, b: string) => sameNote(noteWords(a), noteWords(b));
test("the same thing in other words is the same note", () => {
  assert.ok(same("You are learning Clair de lune", "You are learning Clair de lune."));
  assert.ok(same("You are learning Clair de lune", "You practise Clair de lune on the piano"));
  assert.ok(same("Your dog is called Rex", "Rex is your dog"));
  assert.ok(same("あなたは猫を飼っている", "あなたは猫を飼っています"));
  assert.ok(same("You are vegan", "You’re vegan"));
});
test("another thing is not", () => {
  assert.ok(!same("You are learning Clair de lune", "You are learning chess"));
  assert.ok(!same("Your dog is called Rex", "Your sister lives in Oslo"));
  assert.ok(!same("You are vegan", "You are learning to cook vegan food for your sister"));
  assert.ok(!same("", ""));
});
