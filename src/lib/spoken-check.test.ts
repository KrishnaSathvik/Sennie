import assert from "node:assert/strict";
import { test } from "node:test";
import { saidAs } from "./spoken-check.ts";

const same: [string, string][] = [
  ["I'm glad you came back.", "I’m glad you came back"],
  ["Try the warm-up first.", "Try the warm up first."],
  ["Play it at 96 BPM.", "Play it at ninety-six BPM."],
  ["That's $396 a month.", "That's three hundred and ninety-six dollars a month."],
  ["It was 1,200 steps.", "It was twelve hundred steps."],
  ["About 2.5 seconds, or 40%.", "About two point five seconds, or forty percent."],
  ["Back in 1990.", "Back in nineteen ninety."],
  ["¿Cómo estás hoy?", "¿cómo estás hoy?"],
  ["今日はどうでしたか。", "今日はどうでしたか"],
];
const different: [string, string][] = [
  ["Do not take more.", "Do take more."],
  ["Play it at 96 BPM.", "Play it at ninety-four BPM."],
  ["Call 988 now.", "Call 911 now."],
  ["First slow it down. Then try again.", "First slow it down."],
  ["I hear you.", "I hear you. How can I help you today?"],
  ["I hear you.", ""],
];
for (const [text, said] of same) test(`the same: ${text}`, () => assert.equal(saidAs(text, said), true));
for (const [text, said] of different) test(`not the same: ${text} / ${said}`, () => assert.equal(saidAs(text, said), false));
