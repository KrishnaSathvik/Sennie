import assert from "node:assert/strict";
import { test } from "node:test";
import { canBeAsked } from "./suggestions.ts";

test("things to say to Sennie can be tapped", () => {
  assert.ok(canBeAsked({ title: "Things to try", items: ["Teach me something interesting.", "Listen to me sing and give me feedback.", "Make me a little game.", "Draw my dream house.", "Help me practise English.", "Let's just have a conversation."] }));
  assert.ok(canBeAsked({ title: "A few ideas", items: ["Quiz me on space", "Let’s write a song", "Plan a trip to the sea"] }));
});

test("steps, recipes, phrases and messages stay a list", () => {
  for (const [title, items] of [
    ["Slow practice", ["Play bar five alone", "Let the left hand rest", "Add the right hand"]],
    ["Things to try", ["Slow the left hand down", "Count out loud", "Record it again"]],
    ["Try this exercise", ["Relax your shoulders", "Breathe in with me", "Let's hold it for four"]],
    ["Getting started", ["Two cups of lentils", "One lemon"]],
    ["Ways to start", ["Hi Sam, it was good to see you", "I miss our walks, call me"]],
    ["Phrases for the café", ["Bring me the bill, please", "Give me a coffee, please"]],
    [null, ["Teach me something", "Make me a game"]],
    ["Things to try", ["Teach me something"]],
  ] as [string | null, string[]][]) assert.equal(canBeAsked({ title, items }), false, title ?? "untitled");
});
