import assert from "node:assert/strict";
import { test } from "node:test";
import { effortFor } from "./effort.ts";

test("ordinary talk is quick, and only hard questions are thought about longer", () => {
  for (const easy of ["", "hello", "listen to this!", "how do I blend this sky?", "what time does the museum open?", "I'm still tired"]) assert.equal(effortFor(easy), "low", easy);
  for (const harder of ["explain why my bread sinks", "compare these two takes in detail", "it keeps crashing when I save", "a".repeat(901)]) assert.equal(effortFor(harder), "medium", harder);
  assert.equal(effortFor("walk me through it, I tried everything"), "high");
  assert.equal(effortFor("and this?", 2), "medium");
});
