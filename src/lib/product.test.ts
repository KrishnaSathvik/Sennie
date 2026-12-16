import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { METRICS } from "./metrics.ts";
import { MODELS } from "./server/models.ts";
import { nowInWords, PRODUCT, type Now } from "./server/prompts/product.ts";

const now: Now = { message: { typed: true, kinds: [] }, isPrivate: false, memory: true, measuring: true, guest: true, used: 3, most: 40, callMinutes: 10, resets: "6:00 PM" };
const PROMPTS = new URL("./server/prompts/", import.meta.url);

test("what Sennie knows about itself names the models that are really used, and says who made the app", () => {
  for (const model of [MODELS.astra, MODELS.live, MODELS.voice, MODELS.picture]) assert.ok(PRODUCT.includes(model), model);
  assert.match(PRODUCT, /Krishna made the app/);
});

test("it is knowledge: nobody's questions or ready answers are in it", () => {
  assert.doesNotMatch(PRODUCT, /\?|"|“/);
});

test("model names and the list of what can be made are written in one place", () => {
  for (const name of readdirSync(new URL("./server/", import.meta.url)).filter((name) => name.endsWith(".ts") && name !== "models.ts")) {
    assert.doesNotMatch(readFileSync(new URL(`./server/${name}`, import.meta.url), "utf8"), /"gpt-/, name);
  }
  for (const name of ["tasks.ts", "live.ts"]) {
    const text = readFileSync(new URL(name, PROMPTS), "utf8");
    assert.ok(text.includes("PRODUCT"), name);
    assert.doesNotMatch(text, /flash cards|timelines|chord shapes/, name);
  }
});

test("how things are now follows the app", () => {
  const open = nowInWords(now);
  assert.match(open, /with typed words\. It is not a live call/);
  assert.match(open, /conversation is normal/);
  assert.match(open, /Memory is on/);
  assert.match(open, /does not mean none are saved/);
  assert.match(open, /roughly 10 minutes of live talk\./);
  assert.match(nowInWords({ ...now, message: { typed: false, kinds: ["audio"] } }), /with recorded audio\. It is not/);
  assert.match(nowInWords({ ...now, message: { typed: true, kinds: ["image", "image", "video"] } }), /with typed words and photos and video\./);
  assert.match(open, /without an account/);
  assert.match(open, /counted today: 3, with a ceiling of 40/);
  assert.doesNotMatch(open, /can use it 40/);
  assert.match(PRODUCT, /never turn either into a number of messages/);
  const off = nowInWords({ ...now, message: null, memory: false, measuring: false, guest: false });
  assert.match(off, /This is a live voice call/);
  assert.match(off, /Not here, but in the message box/);
  assert.match(off, /Memory is off/);
  assert.match(off, /Patterns is off/);
  assert.match(off, /signed in with an email/);
  const hidden = nowInWords({ ...now, isPrivate: true });
  assert.match(hidden, /conversation is private/);
  assert.match(hidden, /Memory is not used here/);
  assert.doesNotMatch(hidden, /given some of what is saved/);
});

test("every measurement is there under its own rule for comparing", () => {
  for (const { id, label, needsTarget, needsReference } of Object.values(METRICS)) {
    if (id === "activity_seconds") continue;
    const at = PRODUCT.indexOf(label.toLowerCase());
    assert.ok(at > 0, label);
    const rule = PRODUCT.slice(at).split(/: /)[1];
    assert.match(rule, needsReference ? /^the same piece, against a version/ : needsTarget ? /^the same piece or exercise/ : /^the same speech/, label);
  }
});
