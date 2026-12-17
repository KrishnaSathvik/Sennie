// Runs against the local app for tests (3002), Supabase and the stand-in (4010). Makes two guests and deletes them.
// node --env-file=.env.development.local tests/engine.mjs
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mustUse } from "./which-ai.mjs";

const { NEXT_PUBLIC_SUPABASE_URL: SUPABASE, NEXT_PUBLIC_SUPABASE_KEY: PUBLIC, CRON_SECRET } = process.env;
const APP = process.env.APP_URL ?? "http://localhost:3002";
const STAND_IN = process.env.STAND_IN_URL ?? "http://127.0.0.1:4010";
assert.match(SUPABASE, /127\.0\.0\.1|localhost/, "only ever run this against a local database");
await mustUse(APP, STAND_IN);
const sql = (query) => execFileSync("docker", ["exec", "-i", "supabase_db_lilt", "psql", "-U", "postgres", "-tA", "-v", "ON_ERROR_STOP=1"], { input: query, stdio: ["pipe", "pipe", "pipe"] }).toString().trim();
const folder = mkdtempSync(join(tmpdir(), "lilt-test-"));
const ff = (...args) => execFileSync("ffmpeg", ["-v", "error", "-y", ...args]);
const file = (name) => join(folder, name);
ff("-f", "lavfi", "-i", "sine=440:d=4", file("a.m4a"));
ff("-f", "lavfi", "-i", "testsrc=d=3:s=320x240", "-f", "lavfi", "-i", "sine=300:d=3", "-pix_fmt", "yuv420p", file("v.mp4"));
ff("-f", "lavfi", "-i", "testsrc=d=1:s=320x240", "-frames:v", "1", file("i.png"));

async function guest() {
  const response = await fetch(`${SUPABASE}/auth/v1/signup`, { method: "POST", headers: { apikey: PUBLIC, "content-type": "application/json" }, body: "{}" });
  const body = await response.json();
  const auth = { authorization: `Bearer ${body.access_token}` };
  const call = (path, init = {}) => fetch(`${APP}/api/${path}`, { ...init, headers: { ...auth, "content-type": "application/json" }, body: init.json === undefined ? undefined : JSON.stringify(init.json) });
  const json = async (path, init) => (await call(path, init)).json();
  return { id: body.user.id, token: body.access_token, call, json };
}
async function upload(who, name, kind, type, seconds, id = crypto.randomUUID()) {
  const bytes = readFileSync(file(name));
  const start = await who.call("media/init", { method: "POST", json: { id, kind, type, bytes: bytes.length, seconds } });
  assert.equal(start.status, 200, await start.clone().text());
  const { path, token } = await start.json();
  const put = await fetch(`${SUPABASE}/storage/v1/object/upload/sign/clips/${path}?token=${token}`, { method: "PUT", headers: { "content-type": type, "x-upsert": "true" }, body: bytes });
  assert.equal(put.status, 200, await put.text());
  const done = await who.call("media/complete", { method: "POST", json: { id, peaks: kind === "image" ? [] : [0.1, 0.5, 1] } });
  assert.equal(done.status, 200, await done.clone().text());
  return { ...(await done.json()), path };
}
async function turn(who, more = {}) {
  const json = { id: crypto.randomUUID(), conversation: crypto.randomUUID(), text: "", media: [], zone: "America/Chicago", private: false, ...more };
  const response = await who.call("turns", { method: "POST", json });
  if (response.status !== 200) return { status: response.status, ...(await response.json()), json };
  const events = (await response.text()).trim().split("\n").map((line) => JSON.parse(line));
  return { status: 200, events, kinds: events.filter((event) => event.type !== "text").map((event) => (event.type === "stage" ? event.stage : event.type)).join(" "), last: events.at(-1), turn: events.at(-1).turn, json };
}
const astraCalls = async () => (await (await fetch(`${STAND_IN}/calls`)).json()).filter((call) => call.service === "astra");
const tests = [];
const test = (name, work) => tests.push([name, work]);

sql("delete from network_usage"); // Earlier runs today count towards the limit for one network.
const a = await guest();
const b = await guest();
let piano;

test("audio: notices first, then speaks, then saves everything", async () => {
  const media = await upload(a, "a.m4a", "audio", "audio/mp4", 4);
  piano = await turn(a, { text: "piano goal", media: [media.id] });
  assert.match(piano.kinds, /^understanding heard (voice ){2,}voice-end saved$/);
  assert.equal(piano.turn.activities.length, 2);
  assert.equal(piano.turn.activities[0].target, "Clair de lune");
  assert.deepEqual([piano.turn.activities[0].startMs, piano.turn.activities[0].endMs], [0, 3000]);
  assert.equal(piano.turn.heard.length, 2);
  assert.deepEqual(piano.turn.media.map((item) => [item.id, item.kind, item.peaks.length]), [[media.id, "audio", 3]]);
  assert.equal(piano.events.filter((event) => event.type === "voice").map((event) => event.text).join(" "), piano.turn.reply);
  assert.equal(sql(`select count(*) from memories where user_id='${a.id}'`), "1");
  assert.equal(sql(`select status from goals where user_id='${a.id}'`), "suggested");
  assert.equal(sql(`select count(*) from analysis_runs where user_id='${a.id}'`), "1");
});
test("video with research: hosted video, no mixed tools, sources saved, files removed from OpenAI", async () => {
  const media = await upload(a, "v.mp4", "video", "video/mp4", 3);
  const result = await turn(a, { text: "look up advice for this painting", media: [media.id] });
  assert.equal(result.kinds, "understanding heard researching voice voice voice voice-end saved".replace("voice voice voice ", result.events.filter((event) => event.type === "voice").map(() => "voice ").join("")));
  assert.equal(result.turn.sources.length, 2);
  assert.equal(result.turn.activities[0].project, "Lake painting");
  const search = (await (await fetch(`${STAND_IN}/calls`)).json()).filter((call) => call.service === "search").at(-1);
  assert.ok(search.query.length <= 200 && !search.query.includes("Clair"));
  const saved = await a.json(`sources/${result.turn.sources[0].id}`, { method: "PATCH", json: { saved: true } });
  assert.equal(saved.saved, true);
});
test("image, and text alone", async () => {
  const media = await upload(a, "i.png", "image", "image/png", 0);
  const picture = await turn(a, { media: [media.id] });
  assert.equal(picture.turn.media[0].kind, "image");
  const typed = await turn(a, { text: "hello there" });
  assert.equal(typed.turn.request, "hello there");
  assert.equal(typed.kinds, "understanding voice voice voice-end saved");
  assert.equal((await turn(a, { text: "piano" })).turn.transcript, "", "typed words are not also what was said");
});
test("what it knows reaches the next talk", async () => {
  await turn(a, { text: "Clair again" });
  const { text } = (await astraCalls()).at(-1);
  assert.match(text, /You are learning Clair de lune/);
  assert.match(text, /Known names[\s\S]*Lake painting/);
  assert.match(text, /Lately:/);
  assert.match(text, /Older talks that may matter[\s\S]*smoother/);
});
test("the same thing is remembered once, and stays off when turned off", async () => {
  const count = (more = "") => sql(`select count(*) from memories where user_id='${a.id}' and content like 'You are learning Clair%' ${more}`);
  const media = await upload(a, "a.m4a", "audio", "audio/mp4", 4);
  sql(`update memories set enabled = false where user_id='${a.id}' and content like 'You are learning Clair%'`);
  const again = await turn(a, { text: "piano goal", media: [media.id] });
  assert.equal(again.status, 200);
  assert.deepEqual([count(), count("and enabled")], ["1", "0"]);
  assert.equal(sql(`select count(*) from goals where user_id='${a.id}'`), "1");
  sql(`update memories set enabled = true where user_id='${a.id}'`);
  assert.equal((await a.call(`turns/${again.turn.id}`, { method: "DELETE" })).status, 200);
});
test("memory off: nothing remembered is sent or added", async () => {
  await a.call("me", { method: "PATCH", json: { memoryEnabled: false } });
  const before = sql(`select count(*) from memories where user_id='${a.id}'`);
  await turn(a, { text: "piano" });
  assert.doesNotMatch((await astraCalls()).at(-1).text, /remember|Lately|Known names/);
  assert.equal(sql(`select count(*) from memories where user_id='${a.id}'`), before);
  await a.call("me", { method: "PATCH", json: { memoryEnabled: true } });
});
test("a retry while working pays once and gives the same reply", async () => {
  const before = (await astraCalls()).length;
  const json = { id: crypto.randomUUID(), conversation: crypto.randomUUID(), text: "slow piano" };
  const [first, second] = await Promise.all([turn(a, json), new Promise((resolve) => setTimeout(resolve, 2000)).then(() => turn(a, json))]);
  assert.equal(first.turn.reply, second.turn.reply);
  assert.equal((await astraCalls()).length, before + 1);
  assert.equal(sql(`select count(*) from turns where id='${json.id}'`), "1");
});
test("a failure keeps the recording, is not counted, and can be tried again", async () => {
  const media = await upload(a, "a.m4a", "audio", "audio/mp4", 4);
  const used = () => sql(`select turns from daily_usage where user_id='${a.id}'`);
  const before = used();
  const failed = await turn(a, { text: "fail", media: [media.id] });
  assert.equal(failed.last.type, "error");
  assert.equal(used(), before);
  const again = await turn(a, { ...failed.json, text: "piano" });
  assert.equal(again.last.type, "saved");
});
test("cancel: not saved, recording gone", async () => {
  const media = await upload(a, "a.m4a", "audio", "audio/mp4", 4);
  const id = crypto.randomUUID();
  const running = turn(a, { id, text: "slow piano", media: [media.id] });
  await new Promise((resolve) => setTimeout(resolve, 2500));
  assert.equal((await a.json(`turns/${id}`)).status, "working");
  assert.equal((await a.json(`turns/${id}/cancel`, { method: "POST" })).cancelled, true);
  assert.equal((await running).last.type, "cancelled");
  assert.equal((await a.call(`turns/${id}`)).status, 404);
  assert.equal((await a.call(`media/${media.id}`)).status, 404);
  assert.equal(sql(`select count(*) from storage.objects where name='${media.path}'`), "0");
});
test("it knows itself and how the app is set, also in private, with memory off and when it replies in a second step", async () => {
  const last = async () => (await astraCalls()).at(-1);
  await turn(a, { text: "hello again" });
  const open = await last();
  assert.match(open.instructions, /What you know about yourself and this app/);
  assert.match(open.text, /with typed words\. It is not a live call/);
  assert.match(open.text, /conversation is normal/);
  assert.match(open.text, /Memory is on/);
  assert.match(open.text, /without an account/);
  const used = Number(/Uses counted today: (\d+)/.exec(open.text)[1]);
  assert.equal(used, Number(sql(`select turns from daily_usage where user_id='${a.id}'`)));
  await a.call("me", { method: "PATCH", json: { memoryEnabled: false, insightsEnabled: false } });
  try {
    await turn(a, { text: "look up the weather" });
    const second = await last();
    assert.equal(second.name, "reply");
    assert.match(second.instructions, /What you know about yourself and this app/);
    assert.match(second.text, /Memory is off/);
    assert.match(second.text, /Patterns is off/);
  } finally {
    await a.call("me", { method: "PATCH", json: { memoryEnabled: true, insightsEnabled: true } });
  }
  await turn(a, { text: "hello in private", private: true });
  assert.match((await last()).text, /conversation is private/);
});

test("the fixed words are the same for everyone and are read back from the cache; nobody's own words are ever kept there", async () => {
  const last = async () => (await astraCalls()).at(-1);
  await turn(a, { text: "hello zebra" });
  const first = await last();
  await turn(b, { text: "hello walrus", private: true });
  const second = await last();
  assert.equal(second.wrong, null); // The stand-in refuses any other order, and any mark on what they sent.
  assert.equal(first.instructions, second.instructions);
  assert.doesNotMatch(second.instructions, /walrus|zebra|In the app right now/);
  assert.match(second.text, /walrus/);
  assert.deepEqual(second.cache, { cached_tokens: 1200, cache_write_tokens: 0 });
  // 1,200 read back at $0.40, the other 300 at $8, and what came out at $40, for a million each.
  const [input, output, cost] = sql(`select input_units, output_units, micro_usd from usage_ledger where user_id='${a.id}' and service='gpt-6.3-astra' order by id desc limit 1`).split("|").map(Number);
  assert.equal(input, 1500);
  assert.equal(cost, 1200 * 0.4 + 300 * 8 + output * 40);
});

test("private talk: replies, then nothing is left", async () => {
  const media = await upload(a, "a.m4a", "audio", "audio/mp4", 4);
  const before = sql(`select (select count(*) from turns), (select count(*) from memories), (select count(*) from activities)`);
  const result = await turn(a, { media: [media.id], private: true, earlier: [{ you: "my secret topic", lilt: "Go on." }] });
  assert.equal(result.last.type, "saved");
  assert.ok(result.turn.reply.length > 10);
  assert.match((await astraCalls()).at(-1).text, /my secret topic/);
  assert.doesNotMatch((await astraCalls()).at(-1).text, /Lately|What you remember/);
  assert.equal(sql(`select (select count(*) from turns), (select count(*) from memories), (select count(*) from activities)`), before);
  assert.equal(sql(`select count(*) from storage.objects where name='${media.path}'`), "0");
});
test("a private talk that fails: the recording waits for a retry, and letting go of it deletes it", async () => {
  const before = sql(`select (select count(*) from turns), (select count(*) from memories), (select count(*) from activities)`);
  const left = (media) => sql(`select (select count(*) from storage.objects where name='${media.path}'), (select count(*) from media_assets where id='${media.id}')`);
  const [media, other] = [await upload(a, "a.m4a", "audio", "audio/mp4", 4), await upload(a, "a.m4a", "audio", "audio/mp4", 4)];
  const failed = await turn(a, { text: "fail", media: [media.id], private: true });
  assert.equal(failed.last.type, "error");
  assert.equal(left(media), "1|1");
  await a.call(`turns/${failed.json.id}/cancel`, { method: "POST" });
  await a.call(`media/${media.id}`, { method: "DELETE" });
  assert.equal(left(media), "0|0");
  const second = await turn(a, { text: "fail", media: [other.id], private: true });
  assert.equal((await turn(a, { ...second.json, text: "piano" })).last.type, "saved");
  assert.equal(left(other), "0|0", "gone once the retry works");
  assert.equal(sql(`select (select count(*) from turns), (select count(*) from memories), (select count(*) from activities)`), before);
});
test("crisis is flagged and never searched", async () => {
  const result = await turn(a, { text: "crisis" });
  assert.equal(result.turn.crisis, true);
  const spoken = result.events.filter((event) => event.type === "voice").map((event) => event.text.trim());
  assert.equal(spoken.join(" "), result.turn.reply);
  assert.ok(spoken.every((part) => !/[.?!]\s/.test(part)), "one sentence at a time");
  assert.equal(result.turn.sources.length, 0);
  assert.deepEqual(result.turn.activities.map((item) => [item.kind, item.title]), [["personal_conversation", "A talk"]]);
  assert.equal(sql(`select count(*) from turn_topics where turn_id='${result.turn.id}'`), "0");
});
test("someone in danger is not measured, and nothing about it is remembered", async () => {
  const media = await upload(a, "a.m4a", "audio", "audio/mp4", 4);
  const { turn: said, events } = await turn(a, { text: "crisis", media: [media.id] });
  assert.equal(events.some((event) => ["measuring", "comparing", "researching", "recalling"].includes(event.stage)), false);
  assert.equal(said.written, null);
  assert.equal(said.making, null);
  const left = (table) => Number(sql(`select count(*) from ${table} where turn_id = '${said.id}'`));
  for (const table of ["analysis_runs", "turn_topics", "research_runs", "creations", "creation_tries"]) assert.equal(left(table), 0, table);
  for (const table of ["memories", "goals"]) assert.equal(sql(`select count(*) from ${table} where source_turn_id = '${said.id}'`), "0", table);
  assert.equal((await (await a.call(`analysis`, { method: "POST", json: { turnId: said.id } })).json()).queued, false, "not when asked for later either");
  await turn(a, { text: "good morning" });
  assert.doesNotMatch((await astraCalls()).at(-1).text, /voice broke|terrible night/);
});
test("a crisis talk is never brought up again", async () => {
  await turn(a, { text: "crisis about the lighthouse" });
  await turn(a, { text: "draw me a lighthouse" });
  assert.doesNotMatch((await astraCalls()).at(-1).text, /crisis about/);
  await turn(a, { text: "remember when lighthouse" });
  assert.doesNotMatch((await astraCalls()).at(-1).text, /crisis about/);
});
test("the right numbers come before the first word, for the danger and the country", async () => {
  sql(`update daily_usage set turns = 0, micro_usd = 0 where user_id = '${a.id}'`); // One guest does all of this, which is more than a day allows.
  const about = async (text, zone) => {
    const { kinds, events, turn: said } = await turn(a, { text, zone });
    assert.match(kinds, /^understanding help voice /, text);
    const { danger, country } = events.find((event) => event.type === "help");
    assert.deepEqual([said.danger, said.country], [danger, country]);
    return [danger, country];
  };
  assert.deepEqual(await about("crisis", "America/Chicago"), ["self", "US"]);
  assert.deepEqual(await about("crisis, locked in", "Europe/London"), ["abuse", "GB"]);
  assert.deepEqual(await about("crisis, chest", "Asia/Kolkata"), ["medical", "IN"]);
  assert.deepEqual(await about("crisis in japan", "America/Chicago"), ["self", "JP"], "what they said wins");
  assert.deepEqual(await about("crisis", "Asia/Tokyo"), ["self", null]);
  await turn(a, { text: "hello", zone: "Europe/London" });
  const { text } = (await astraCalls()).at(-1);
  assert.match(text, /Help where they are[^\n]*999[^\n]*116 123/);
  assert.doesNotMatch(text, /988/);
});
const callsTo = async (service) => (await (await fetch(`${STAND_IN}/calls`)).json()).filter((call) => call.service === service).length;
test("the words come before their sound, and a muted reply is written, saved and never spoken or paid for as speech", async () => {
  const aloud = await turn(a, { text: "hello" });
  const first = aloud.events.findIndex((event) => event.type === "text");
  assert.ok(first >= 0 && first < aloud.events.findIndex((event) => event.type === "voice"), "the words waited for the sound");
  const before = await callsTo("speech");
  const muted = await turn(a, { text: "crisis", speak: false });
  assert.equal(muted.kinds, "understanding help voice-end saved");
  assert.equal(muted.events.filter((event) => event.type === "text").map((event) => event.text).join(" "), muted.turn.reply);
  assert.equal(await callsTo("speech"), before);
  const again = await turn(a, { ...muted.json });
  assert.equal(again.last.turn.id, muted.turn.id);
  assert.equal(await callsTo("speech"), before, "trying a muted one again spoke it");
});
test("one saved reply is read out on request, only to its owner, and counted", async () => {
  const { turn: said } = await turn(a, { text: "hello", speak: false });
  const spent = () => Number(sql(`select coalesce(sum(micro_usd), 0) from usage_ledger where user_id = '${a.id}'`));
  const before = spent();
  const read = async (who, id, json = {}) => who.call(`turns/${id}/say`, { method: "POST", json });
  const response = await read(a, said.id);
  assert.equal(response.status, 200);
  const events = (await response.text()).trim().split("\n").map((line) => JSON.parse(line));
  assert.equal(events.filter((event) => event.type === "voice").map((event) => event.text).join(" "), said.reply);
  assert.ok(events.filter((event) => event.type === "voice").every((event) => event.audio));
  assert.equal(events.at(-1).type, "voice-end");
  assert.ok(spent() > before, "the speech was not counted");
  assert.equal((await read(b, said.id)).status, 404);
  const hidden = await read(b, crypto.randomUUID(), { private: { text: "Only said here.", careful: false } });
  assert.match(await hidden.text(), /Only said here/);
});
test("leaving while a reply is read out: the rest is not made, and the money is settled", async () => {
  const c = await guest();
  try {
    const speech = async () => (await (await fetch(`${STAND_IN}/calls`)).json()).filter((call) => call.service === "speech" && /of the long story/.test(call.words)).length;
    const text = Array.from({ length: 30 }, (_, n) => `This is part ${n + 1} of the long story.`).join(" ");
    const leave = new AbortController();
    const response = await c.call(`turns/${crypto.randomUUID()}/say`, { method: "POST", json: { private: { text, careful: true } }, signal: leave.signal });
    for (const reader = response.body.getReader(), seen = []; !seen.join("").includes('"type":"voice"'); ) seen.push(Buffer.from((await reader.read()).value).toString());
    leave.abort();
    const held = () => sql(`select count(*) from turn_claims where user_id = '${c.id}'`);
    for (let tries = 0; tries < 50 && held() !== "0"; tries++) await new Promise((resolve) => setTimeout(resolve, 200));
    assert.equal(held(), "0", "nothing stays held back");
    const made = await speech();
    assert.ok(made < 15, `${made} of 30 were made`);
    await new Promise((resolve) => setTimeout(resolve, 2000));
    assert.equal(await speech(), made, "and no more after that");
    const [ledger, day] = sql(`select (select coalesce(sum(micro_usd), 0) from usage_ledger where user_id = '${c.id}'), (select micro_usd from daily_usage where user_id = '${c.id}')`).split("|").map(Number);
    assert.ok(ledger > 0 && Math.abs(ledger - day) <= made + 1, `${ledger} written down, ${day} counted`);
  } finally {
    await c.call("me", { method: "DELETE" });
  }
});
test("something from earlier is looked at again only by its owner, in its own talk, and never in a private one", async () => {
  const photo = await upload(a, "i.png", "image", "image/png", 0);
  const { turn: shown } = await turn(a, { text: "look at this", media: [photo.id], speak: false });
  const look = (who, more = {}) => turn(who, { conversation: shown.conversationId, text: "and the corner?", look: [photo.id], speak: false, ...more });
  const again = await look(a);
  assert.deepEqual(again.turn.looked, [photo.id]);
  assert.deepEqual(again.turn.media, []);
  const call = (await astraCalls()).filter((item) => item.name === "turn").at(-1);
  assert.deepEqual(call.kinds, ["image"]);
  assert.match(call.text, /Not new/);
  const next = await turn(a, { conversation: shown.conversationId, text: "thanks", speak: false });
  assert.deepEqual(next.turn.looked, []);
  assert.deepEqual((await astraCalls()).filter((item) => item.name === "turn").at(-1).kinds, []);
  assert.equal((await look(b)).status, 400);
  assert.equal((await look(a, { conversation: crypto.randomUUID() })).status, 400);
  assert.equal((await look(a, { private: true })).status, 400);
});
test("a voice that fails never takes the words with it", async () => {
  const { kinds, events, turn: said } = await turn(a, { text: "no voice" });
  assert.equal(kinds, "understanding voice voice voice voice-end saved");
  const spoken = events.filter((event) => event.type === "voice");
  assert.deepEqual(spoken.map((event) => event.audio === null), [false, true, false]);
  assert.equal(spoken.map((event) => event.text).join(" "), said.reply);
});
test("what the voice says otherwise than written is never played, and a line that breaks is not waited for", async () => {
  const wrong = await turn(a, { text: "wrong voice" });
  assert.deepEqual(wrong.events.filter((event) => event.type === "voice").map((event) => event.audio === null), [false, true, false]);
  const lost = await turn(a, { text: "lost voice" });
  const pieces = lost.events.filter((event) => event.type === "voice");
  assert.deepEqual(pieces.map((event) => event.audio === null), [false, true, true, true]);
  assert.equal(pieces.map((event) => event.text).join(" "), lost.turn.reply);
  assert.equal(lost.last.type, "saved");
  const sound = Buffer.from(pieces[0].audio, "base64");
  assert.deepEqual([sound.subarray(0, 4).toString(), sound.readUInt32LE(24), sound.readUInt32LE(40)], ["RIFF", 24000, sound.length - 44]);
});
test("in danger there is an answer even when Astra cannot write one", async () => {
  const { kinds, turn: said } = await turn(a, { text: "crisis, no reply" });
  assert.match(kinds, /^understanding help voice /);
  assert.match(said.reply, /reach a person now/);
  assert.equal(said.danger, "self");
  const started = Date.now();
  const late = await turn(a, { text: "crisis, no end" });
  assert.match(late.turn.reply, /reach a person now/);
  assert.ok(Date.now() - started < 45_000, "waited too long for an answer that never came");
});
test("something painful stays in its talk, and only what they asked to be remembered is", async () => {
  const c = await guest();
  try {
    const media = await upload(c, "a.m4a", "audio", "audio/mp4", 4);
    const { turn: said } = await turn(c, { text: "hard news with a list", media: [media.id] });
    assert.equal(said.crisis, false);
    assert.equal((await c.call(`turns/${said.id}/make`, { method: "POST", json: {} })).status, 200, "it can still help in that talk");
    for (const table of ["analysis_runs", "turn_topics"]) assert.equal(sql(`select count(*) from ${table} where turn_id = '${said.id}'`), "0", table);
    assert.equal(sql(`select string_agg(content, '|') from memories where user_id = '${c.id}'`), "They are allergic to penicillin");
    for (const table of ["goals", "projects"]) assert.equal(sql(`select count(*) from ${table} where user_id = '${c.id}'`), "0", table);
    assert.deepEqual(said.activities.map((item) => [item.title, item.label, item.excluded]), [["A talk", null, true]]);
    await turn(c, { text: "hello again about the list and the scan news" });
    assert.doesNotMatch((await astraCalls()).at(-1).text, /hard news|went quiet|scan\b(?! news)|Before Thursday/);
    await turn(c, { text: "remember when carry" });
    assert.match((await astraCalls()).at(-1).text, /never searched/);
    const view = await c.json("patterns?period=week&zone=America/Chicago");
    assert.deepEqual([view.counts.audios, view.made], [0, null]);
    // Not later, and not by calling it something else.
    assert.equal((await c.json("analysis", { method: "POST", json: { turnId: said.id } })).queued, false);
    await c.call(`activities/${said.activities[0].id}`, { method: "PATCH", json: { kind: "singing", excluded: false } });
    assert.equal(sql(`select count(*) from analysis_runs where user_id = '${c.id}'`), "0");
  } finally {
    await c.call("me", { method: "DELETE" });
  }
});
test("what follows danger in the same talk is not measured or counted either", async () => {
  const conversation = crypto.randomUUID();
  await turn(a, { text: "crisis", conversation });
  const media = await upload(a, "a.m4a", "audio", "audio/mp4", 4);
  const { turn: after } = await turn(a, { text: "piano goal", media: [media.id], conversation });
  assert.deepEqual(after.activities.map((item) => item.excluded), [true]);
  for (const table of ["analysis_runs", "turn_topics"]) assert.equal(sql(`select count(*) from ${table} where turn_id = '${after.id}'`), "0", table);
});
test("an ordinary talk is not measured until they say it was practice", async () => {
  const media = await upload(a, "a.m4a", "audio", "audio/mp4", 4);
  const { turn: said } = await turn(a, { media: [media.id] });
  const runs = () => sql(`select count(*) from analysis_runs where turn_id = '${said.id}'`);
  assert.equal(said.activities[0].kind, "personal_conversation");
  assert.equal(runs(), "0");
  assert.equal((await a.json("analysis", { method: "POST", json: { turnId: said.id } })).queued, false);
  const change = (json) => a.call(`activities/${said.activities[0].id}`, { method: "PATCH", json });
  await change({ kind: "speaking_practice" });
  assert.equal(runs(), "1");
  await change({ kind: "personal_conversation" });
  assert.equal(runs(), "0");
  assert.equal(sql(`select count(*) from measurements where media_id = '${media.id}'`), "0");
});
test("a later message knows what was noticed before", async () => {
  const conversation = crypto.randomUUID();
  const media = await upload(a, "a.m4a", "audio", "audio/mp4", 4);
  await turn(a, { text: "piano", media: [media.id], conversation });
  await turn(a, { text: "what did you notice?", conversation });
  assert.match((await astraCalls()).at(-1).text, /you noticed: /);
});
test("a link they typed is read, only that one, and kept as a source", async () => {
  const result = await turn(a, { text: "what does https://example.com/guide? say" });
  assert.match(result.kinds, /^understanding opening voice /);
  assert.deepEqual([result.turn.sources.length, result.turn.sources[0].url], [1, "https://example.com/guide"]);
  const scrapes = (await (await fetch(`${STAND_IN}/calls`)).json()).filter((call) => call.service === "scrape");
  assert.equal(scrapes.at(-1).url, "https://example.com/guide");
  const broken = await turn(a, { text: "and https://example.com/broken" });
  assert.match(broken.turn.reply, /couldn't open/);
  const inside = await turn(a, { text: "read http://127.0.0.1:4010/calls" });
  assert.match(inside.turn.reply, /couldn't open/);
  assert.equal((await (await fetch(`${STAND_IN}/calls`)).json()).filter((call) => call.service === "scrape").length, scrapes.length + 1);
});
test("looking back searches their own talks, but not in private or with memory off", async () => {
  const found = await turn(a, { text: "remember when gap year" });
  assert.match(found.kinds, /recalling/);
  await turn(b, { text: "my gap year secret" });
  const again = await turn(a, { text: "remember when secret" });
  assert.match(again.turn.reply, /can't find/);
  const before = (await astraCalls()).length;
  const hidden = await turn(a, { text: "remember when Clair", private: true });
  assert.doesNotMatch(hidden.kinds, /recalling/);
  assert.match((await astraCalls()).at(-1).text, /private talk, so nothing from before/);
  await a.call("me", { method: "PATCH", json: { memoryEnabled: false } });
  await turn(a, { text: "remember when Clair" });
  assert.match((await astraCalls()).at(-1).text, /memory off/);
  await a.call("me", { method: "PATCH", json: { memoryEnabled: true } });
  assert.equal((await astraCalls()).length, before + 4);
});
test("a long talk keeps what it is about: how it began, what they asked, and what matches now, and nothing it must not", async () => {
  const talk = crypto.randomUUID();
  sql(`update daily_usage set turns = 0 where user_id = '${a.id}'`); // One guest does all of this, which is more than a day allows.
  await Promise.all([a, b].map((who) => who.call("me", { method: "PATCH", json: { voice: "calm" } }))); // So that both are people, also when this runs alone.
  const said = (n) =>
    ({ 1: "I am learning Clair de lune from the Suite bergamasque, bars one to eight, my left hand is uneven", 9: "please always call the left hand LH in your notes", 14: "the arpeggio in bar five keeps rushing", 20: "my brother hurt me again last night", 26: "I feel ashamed about my arpeggio teacher", 31: "the arpeggio fingering note I deleted" })[n] ?? `filler message number ${n}`;
  const rows = Array.from({ length: 50 }, (_, index) => index + 1)
    .map((n) => `(gen_random_uuid(), '${talk}', '${a.id}', '2026-01-01', 9, '${said(n)}', '', 'reply ${n}', 'even', now() - interval '1 hour' + ${n} * interval '1 second', ${n === 20}, ${n === 26}, ${n === 31})`)
    .join(",\n");
  sql(`insert into conversations (id, user_id) values ('${talk}', '${a.id}');
    insert into turns (id, conversation_id, user_id, local_day, local_hour, request_text, transcript, reply, delivery, created_at, crisis, sensitive, let_be) values ${rows}`);
  // Someone else's talk with the same words.
  const other = crypto.randomUUID();
  sql(`insert into conversations (id, user_id) values ('${other}', '${b.id}');
    insert into turns (id, conversation_id, user_id, local_day, local_hour, request_text, transcript, reply, delivery) values (gen_random_uuid(), '${other}', '${b.id}', '2026-01-01', 9, 'arpeggio rushing in bar five of someone else', '', 'ok', 'even')`);
  const asked = async (more) => {
    const before = (await astraCalls()).length;
    const result = await turn(a, { conversation: talk, ...more });
    assert.equal(result.last.type, "saved");
    return (await astraCalls()).slice(before).map((call) => call.text).join("\n");
  };
  const text = await asked({ text: "is the arpeggio still rushing in bar five?" });
  const back = text.slice(text.indexOf("From further back in this talk"), text.indexOf("Earlier in this talk:"));
  for (const kept of ["Clair de lune", "call the left hand LH", "arpeggio in bar five keeps rushing"]) assert.match(back, new RegExp(kept), kept);
  for (const left of ["brother hurt me", "ashamed", "I deleted", "someone else", "filler message number 3\n"]) assert.doesNotMatch(text, new RegExp(left), left);
  assert.ok(back.length < 3600, `${back.length} characters from further back`);
  assert.match(text, /filler message number 50/); // The last ones, whole.
  assert.ok(text.split("filler message number").length < 30, "the whole talk was sent");
  // Looking back finds older parts of this talk too, but not someone else's.
  const recalled = await asked({ text: "remember when bergamasque" });
  assert.match(recalled, /"earlier_talks":\[\{"date":"[\d-]+","they_said":"I am learning Clair de lune from the Suite bergamasque/);
  // A private talk never reads anything saved, even under the id of a saved one: only what its own screen sends.
  const hidden = await asked({ text: "arpeggio bar five Clair", private: true, earlier: [{ you: "just now", lilt: "ok" }], before: [{ you: "on the screen: violin scales", lilt: "ok" }] });
  assert.doesNotMatch(hidden, /Clair de lune, bars|keeps rushing|LH/);
  assert.match(hidden, /From further back in this talk[^]*violin scales/);
  assert.equal(sql(`select count(*) from turns where conversation_id = '${talk}'`), "52");
  await a.call(`conversations/${talk}`, { method: "DELETE" });
  sql(`delete from conversations where id = '${other}'`);
});
test("a comparison uses the last one of the same piece, and says when there is none", async () => {
  const media = await upload(a, "a.m4a", "audio", "audio/mp4", 4);
  const same = await turn(a, { text: "compare", media: [media.id] });
  assert.match(same.kinds, /comparing/);
  const { text } = (await astraCalls()).at(-1);
  // Both were written in the same moment, so either can come first.
  assert.match(text, /"earlier_ones":\[\{"date":"[\d-]+","noticed":\[[^\]]*"The opening is soft and even/);
  const other = await upload(a, "a.m4a", "audio", "audio/mp4", 4);
  const fresh = await turn(a, { text: "compare new piece", media: [other.id] });
  assert.match(fresh.turn.reply, /don't have an earlier one/);
  assert.equal(fresh.turn.written, null);
});
test("to compare by ear, both recordings are sent, and the request says which is which", async () => {
  const conversation = crypto.randomUUID();
  const take = async (more) => turn(a, { conversation, media: [(await upload(a, "a.m4a", "audio", "audio/mp4", 4)).id], ...more });
  const first = await take({ text: "piano" });
  const second = await take({ text: "compare all takes" });
  assert.equal(second.last.type, "saved");
  const [listened, reply] = (await astraCalls()).slice(-2);
  // Listening knows the earlier one is there, as words only.
  assert.deepEqual(listened.kinds, ["audio"]);
  assert.match(listened.text, /not the sound or picture[^]*\d: audio, 4\.0 seconds, \d{4}-\d\d-\d\d \d\d:\d\d, in this talk/);
  // The reply has the sound of every one it speaks of, and as many as it says.
  assert.equal(reply.kinds.length, reply.text.match(/^Attachment \d+: /gm).length);
  assert.ok(reply.kinds.length >= 2 && reply.kinds.every((kind) => ["audio", "video", "image"].includes(kind)), reply.kinds.join());
  assert.match(reply.text, /Attachment 1: audio, what they just shared\.[^]*the earlier one, [^\n]*in this talk/);
  assert.ok(second.turn.looked.includes(first.turn.media[0].id), "what was listened to again is kept with the reply");
  // Nothing new attached: one can still be heard again, with no comparison at all.
  const again = await turn(a, { conversation, text: "hear the first again" });
  assert.match(again.turn.reply, /listened to the earlier one again/);
  assert.equal((await astraCalls()).at(-1).kinds.length, 1);
  await a.call(`conversations/${conversation}`, { method: "DELETE" });
});
test("an earlier recording that is gone, left out, private or not theirs is never sent or offered", async () => {
  const conversation = crypto.randomUUID();
  const take = async (who, more) => turn(who, { conversation, media: [(await upload(who, "a.m4a", "audio", "audio/mp4", 4)).id], ...more });
  const offered = (call) => /To hear or see one again yourself[^]*/.exec(call.text)?.[0] ?? "";
  const first = await take(b, { text: "beatbox" });
  // Deleted.
  const doomed = await take(b, { text: "beatbox" });
  await b.call(`turns/${doomed.turn.id}`, { method: "DELETE" });
  await turn(b, { conversation, text: "hello" });
  assert.equal([...offered((await astraCalls()).at(-1)).matchAll(/in this talk/g)].length, 1);
  // The file itself is gone, in the moment it is wanted.
  sql(`update media_assets set path = path || '-gone' where id = '${first.turn.media[0].id}'`);
  const missing = await take(b, { text: "compare all takes" });
  assert.equal(missing.last.type, "saved");
  const reply = (await astraCalls()).at(-1);
  assert.deepEqual(reply.kinds, []);
  assert.match(reply.text, /No sound or picture is attached to this request[^]*"originals":"The earlier one could not be opened/);
  assert.deepEqual(missing.turn.looked, []);
  sql(`update media_assets set path = replace(path, '-gone', '') where id = '${first.turn.media[0].id}'`);
  // A number that is not on the list.
  await turn(b, { conversation, text: "hear number ninety" });
  assert.match((await astraCalls()).at(-1).text, /No sound or picture is attached[^]*could not be opened/);
  // Left out of their patterns.
  sql(`update activities set excluded = true where turn_id in ('${first.turn.id}', '${missing.turn.id}')`);
  await turn(b, { conversation, text: "hello" });
  assert.equal(offered((await astraCalls()).at(-1)), "");
  sql(`update activities set excluded = false where turn_id in ('${first.turn.id}', '${missing.turn.id}')`);
  // A private talk is offered nothing and compares with nothing, also under the id of a saved one.
  const hidden = await take(b, { text: "compare all takes", private: true });
  assert.equal(hidden.last.type, "saved");
  const [listened, told] = (await astraCalls()).slice(-2);
  assert.equal(offered(listened), "");
  assert.deepEqual(told.kinds, []);
  assert.match(told.text, /private talk, so nothing from before/);
  // Someone else.
  const other = crypto.randomUUID();
  await turn(a, { conversation: other, text: "hello" });
  await a.call(`conversations/${other}`, { method: "DELETE" });
  assert.doesNotMatch(offered((await astraCalls()).at(-1)), /Beatboxing|Trying a new beat/);
  // Memory off: this talk can still be gone back to, others cannot.
  await b.call("me", { method: "PATCH", json: { memoryEnabled: false } });
  await turn(b, { text: "hello" });
  assert.equal(offered((await astraCalls()).at(-1)), "");
  await turn(b, { conversation, text: "hear the first again" });
  assert.deepEqual((await astraCalls()).at(-1).kinds, ["audio"]);
  await b.call("me", { method: "PATCH", json: { memoryEnabled: true } });
  await b.call(`conversations/${conversation}`, { method: "DELETE" });
});
/** What one person may spend a day on the local app for tests, see scripts/dev.mjs. */
const limitOfDay = 2_000_000;
test("with little left of the day, an earlier recording is not sent, and the answer rests on the notes", async () => {
  const conversation = crypto.randomUUID();
  const long = async () => {
    const { id } = await upload(b, "a.m4a", "audio", "audio/mp4", 4);
    sql(`update media_assets set seconds = 300, checked = true where id = '${id}'`);
    return id;
  };
  await turn(b, { conversation, text: "beatbox", media: [await long()] });
  const today = sql(`select day from daily_usage where user_id = '${b.id}' order by day desc limit 1`);
  const spent = sql(`select micro_usd from daily_usage where user_id = '${b.id}' and day = '${today}'`);
  // Enough for this message and a plain reply to it, not for ten minutes of sound once more.
  const free = 300_000;
  sql(`update daily_usage set micro_usd = ${limitOfDay - free} where user_id = '${b.id}' and day = '${today}'`);
  const tight = await turn(b, { conversation, text: "compare all takes", media: [await long()] });
  assert.equal(tight.last.type, "saved", JSON.stringify(tight.last));
  const reply = (await astraCalls()).at(-1);
  assert.deepEqual(reply.kinds, []);
  assert.match(reply.text, /limit leaves too little to hear or see the earlier one/);
  assert.ok(Number(sql(`select micro_usd from daily_usage where user_id = '${b.id}' and day = '${today}'`)) <= limitOfDay);
  sql(`update daily_usage set micro_usd = ${spent} where user_id = '${b.id}' and day = '${today}'`);
  await b.call(`conversations/${conversation}`, { method: "DELETE" });
});
test("asking for an exercise belongs to what they were doing, also when Astra names nothing", async () => {
  const conversation = crypto.randomUUID();
  await turn(a, { conversation, text: "beatbox", media: [(await upload(a, "a.m4a", "audio", "audio/mp4", 4)).id] });
  const bare = await turn(a, { conversation, text: "say nothing about it" });
  assert.deepEqual(bare.turn.activities.map((item) => [item.kind, item.label, item.mediaId]), [["other", "Beatboxing", null]]);
  const alone = await turn(a, { text: "say nothing about it" });
  assert.deepEqual(alone.turn.activities.map((item) => [item.kind, item.label]), [["other", null]]);
  for (const talk of [conversation, alone.turn.conversationId]) await a.call(`conversations/${talk}`, { method: "DELETE" });
});
test("what they did not hear is marked, and Sennie itself decides when to think longer", async () => {
  const conversation = crypto.randomUUID();
  const first = await turn(a, { conversation, text: "hello there" });
  await turn(a, { conversation, text: "wait, work out which is safer", cut: { turn: first.turn.id, words: 3 } });
  const [call, reply] = (await astraCalls()).slice(-2);
  assert.match(call.text, /You: I can read… \(they stopped you here/);
  // The words that used to raise it do nothing by themselves.
  assert.deepEqual([call.name, call.effort, reply.name, reply.effort, reply.most], ["turn", "low", "reply", "medium", 4000]);
  await turn(b, { conversation: crypto.randomUUID(), text: "hi", cut: { turn: first.turn.id, words: 1 } });
  assert.equal(sql(`select heard_words from turns where id='${first.turn.id}'`), "3");
  assert.equal((await turn(a, { text: "hi", cut: { turn: "x", words: -1 } })).status, 400);
});
test("something no list has is kept under its own name", async () => {
  const media = await upload(a, "a.m4a", "audio", "audio/mp4", 4);
  const { turn: beat } = await turn(a, { text: "listen to me beatbox", media: [media.id] });
  assert.deepEqual(beat.activities.map((item) => [item.kind, item.label]), [["other", "Beatboxing"]]);
  const section = await a.json("activities/other?zone=UTC&called=beatboxing");
  assert.deepEqual([section.title, section.sessions], ["Beatboxing", 1]);
  assert.equal((await a.call("activities/other?zone=UTC&called=juggling")).status, 404);
  const change = (json) => a.call(`activities/${beat.activities[0].id}`, { method: "PATCH", json }).then((response) => response.json());
  assert.equal((await change({ label: "Vocal drums" })).label, "Vocal drums");
  assert.deepEqual(await change({ kind: "singing" }).then((item) => [item.kind, item.label]), ["singing", null]);
  await turn(a, { text: "hello" });
  assert.doesNotMatch((await astraCalls()).at(-1).text, /Vocal drums/);
});
test("steps are written, never in a crisis, and spoken words are only words", async () => {
  const steps = await turn(a, { text: "give me the steps" });
  assert.deepEqual(steps.turn.written, { title: "A short warm-up", items: ["Hum down from a comfortable note, five times", "Sing the two notes of the jump, slowly", "Put the line back together"], numbers: [] });
  const [again] = await a.json(`turns?conversation=${steps.turn.conversationId}`);
  assert.deepEqual(again.written, steps.turn.written);
  const marked = await turn(a, { text: "markdown" });
  assert.equal(marked.turn.reply, "Here's one idea. Have a look at the guide when you can. It's a good one.");
  assert.equal(marked.events.filter((event) => event.type === "voice").map((event) => event.text).join(" "), marked.turn.reply);
  assert.equal((await turn(a, { text: "crisis steps" })).turn.written, null);
});
test("search and paging in earlier talks", async () => {
  assert.ok((await a.json("conversations?q=clair")).length >= 1);
  assert.equal((await a.json("conversations?q=zzzzz")).length, 0);
  const all = await a.json("conversations");
  assert.ok(all.every((talk) => talk.title));
  const rest = await a.json(`conversations?before=${encodeURIComponent(all[0].createdAt)}`);
  assert.equal(rest.length, all.length - 1);
});
test("cancelling before the message has even arrived: nothing is saved and nothing is paid", async () => {
  const before = (await astraCalls()).length;
  const id = crypto.randomUUID();
  const media = await upload(a, "a.m4a", "audio", "audio/mp4", 4);
  assert.equal((await a.json(`turns/${id}/cancel`, { method: "POST" })).cancelled, true, "it must say that nothing will be kept");
  assert.equal((await turn(a, { id, text: "piano goal, taken back", media: [media.id] })).last.type, "cancelled");
  assert.equal((await turn(a, { id, text: "piano goal, taken back" })).last.type, "cancelled", "nor when it arrives twice");
  assert.equal((await a.call(`turns/${id}`)).status, 404);
  assert.equal(sql(`select count(*) from turns where id = '${id}'`), "0");
  assert.equal((await astraCalls()).length, before, "Astra was asked all the same");
  assert.equal(sql(`select count(*) from storage.objects where name='${media.path}'`), "0");

  // The same in a private talk.
  const hidden = crypto.randomUUID();
  const clip = await upload(a, "a.m4a", "audio", "audio/mp4", 4);
  assert.equal((await a.json(`turns/${hidden}/cancel`, { method: "POST" })).cancelled, true);
  assert.equal((await turn(a, { id: hidden, media: [clip.id], private: true })).last.type, "cancelled");
  assert.equal((await astraCalls()).length, before, "Astra heard a private message that was taken back");
  assert.equal(sql(`select count(*) from storage.objects where name='${clip.path}'`), "0");
});
test("cancelling at any moment: what it says is what happens", async () => {
  sql(`update daily_usage set turns = 0 where user_id = '${a.id}'`); // The same again: by here this one guest has used up a day.
  for (const wait of [0, 5, 10, 20, 40, 80, 400, 1500, 2600, 3500]) {
    const id = crypto.randomUUID();
    const running = turn(a, { id, text: "hello" });
    await new Promise((resolve) => setTimeout(resolve, wait));
    const { cancelled } = await a.json(`turns/${id}/cancel`, { method: "POST" });
    const { last } = await running;
    assert.equal(sql(`select count(*) from turns where id = '${id}'`), cancelled ? "0" : "1", `after ${wait} ms it said cancelled: ${cancelled}`);
    assert.equal(last.type, cancelled ? "cancelled" : "saved", `after ${wait} ms`);
  }
});
test("the server measures how long a recording is, whatever the phone says", async () => {
  const short = await upload(a, "a.m4a", "audio", "audio/mp4", 1);
  assert.ok(Math.abs(short.seconds - 4) < 0.2, `kept ${short.seconds} s for a recording of 4 s`);
  await a.call(`media/${short.id}`, { method: "DELETE" });
  // Far too long, and the phone says ten seconds. Once as it is, and once with nothing in the file that says its length.
  ff("-f", "lavfi", "-i", "sine=200:d=400", "-c:a", "libopus", "-b:a", "16k", file("long.webm"));
  execFileSync("sh", ["-c", `ffmpeg -v error -y -i ${file("long.webm")} -c copy -f webm - > ${file("live.webm")}`]);
  for (const name of ["long.webm", "live.webm"]) {
    const id = crypto.randomUUID();
    const bytes = readFileSync(file(name));
    const { path, token } = await a.json("media/init", { method: "POST", json: { id, kind: "audio", type: "audio/webm", bytes: bytes.length, seconds: 10 } });
    await fetch(`${SUPABASE}/storage/v1/object/upload/sign/clips/${path}?token=${token}`, { method: "PUT", headers: { "content-type": "audio/webm", "x-upsert": "true" }, body: bytes });
    const done = await a.call("media/complete", { method: "POST", json: { id } });
    assert.deepEqual([done.status, (await done.json()).error], [400, "too-long"], name);
    assert.equal(sql(`select (select count(*) from media_assets where id='${id}'), (select count(*) from storage.objects where name='${path}')`), "0|0", `${name} is still kept`);
  }
});
test("a deleted note does not come back by itself, in the same words or others", async () => {
  const c = await guest();
  try {
    const notes = () => sql(`select string_agg(content, '|') from memories where user_id='${c.id}'`);
    const conversation = crypto.randomUUID();
    const first = await turn(c, { text: "piano goal", conversation });
    const [note] = await c.json("memories");
    assert.match(note.content, /Clair de lune/);
    assert.equal((await c.call(`memories/${note.id}`, { method: "DELETE" })).status, 200);
    assert.doesNotMatch(sql(`select coalesce(string_agg(f::text, ' '), '') from forgotten_notes f where user_id='${c.id}'`), /clair|lune/i, "the deleted words are still readable");
    await turn(c, { text: "piano goal again", conversation });
    assert.equal(notes(), "", "came back in the same talk");
    await turn(c, { text: "Clair" });
    assert.doesNotMatch((await astraCalls()).at(-1).text, new RegExp(`Older talks that may matter[^]*${first.turn.request}\\b(?! again|,)`), "the talk it came from is brought up by itself");
    await turn(c, { text: "Clair de lune, piano goal" });
    assert.equal(notes(), "", "came back in another talk");
    await turn(c, { text: "note it otherwise" });
    assert.equal(notes(), "", "came back in other words");
    await turn(c, { text: "please remember Clair" });
    assert.match(notes(), /Clair de lune/, "asked for again, it is kept again");
  } finally {
    await c.call("me", { method: "DELETE" });
  }
});
test("a note that is off is not learned again in other words", async () => {
  const c = await guest();
  try {
    await turn(c, { text: "piano goal" });
    const [note] = await c.json("memories");
    await c.call(`memories/${note.id}`, { method: "PATCH", json: { enabled: false } });
    await turn(c, { text: "note it otherwise" });
    assert.equal(sql(`select count(*) from memories where user_id='${c.id}' and enabled`), "0");
  } finally {
    await c.call("me", { method: "DELETE" });
  }
});
test("what they left out of their patterns does not reach Astra by itself", async () => {
  const c = await guest();
  try {
    const { turn: said } = await turn(c, { text: "listen to me beatbox" });
    await c.call(`activities/${said.activities[0].id}`, { method: "PATCH", json: { excluded: true } });
    const { turn: piano } = await turn(c, { text: "piano goal" });
    for (const item of piano.activities) await c.call(`activities/${item.id}`, { method: "PATCH", json: { excluded: true } });
    await turn(c, { text: "hello, beatbox and piano goal" });
    const { text } = (await astraCalls()).at(-1);
    assert.doesNotMatch(text, /Beatboxing|Known names|Older talks that may matter|Lately/);
  } finally {
    await c.call("me", { method: "DELETE" });
  }
});
test("the export holds every table with something about them", async () => {
  await turn(a, { text: "piano goal" });
  const all = await a.json("me/export");
  // Every table that leads to a person, by itself or through a turn. Claims only exist while a reply is being made.
  const tables = sql("select distinct table_name from information_schema.columns where table_schema='public' and column_name in ('user_id', 'turn_id')").split("\n").filter((name) => name !== "turn_claims");
  assert.deepEqual(tables.filter((name) => !(name in all)), []);
  assert.ok(all.turn_topics.length > 0 && all.turn_topics.every((row) => all.turns.some((item) => item.id === row.turn_id)));
  assert.deepEqual(all.daily_usage.map((row) => row.user_id), [a.id]);
});
test("signing in keeps what either side had switched off", async () => {
  const [c, d] = [await guest(), await guest()];
  try {
    await turn(c, { text: "piano goal" });
    await turn(d, { text: "piano goal" });
    const [note] = await c.json("memories");
    await c.call(`memories/${note.id}`, { method: "PATCH", json: { enabled: false } });
    await c.call("me", { method: "PATCH", json: { memoryEnabled: false } });
    await d.call("me", { method: "PATCH", json: { insightsEnabled: false } });
    sql(`select merge_user('${c.id}', '${d.id}')`);
    const me = await d.json("me");
    assert.deepEqual([me.memoryEnabled, me.insightsEnabled], [false, false]);
    assert.equal(sql(`select string_agg(enabled::text, ',') from memories where user_id='${d.id}' and content like '%Clair%'`), "false", "one note, and off");
    // To an account that is brand new.
    const e = await guest();
    sql(`select merge_user('${d.id}', '${e.id}')`);
    const fresh = await e.json("me");
    assert.deepEqual([fresh.memoryEnabled, fresh.insightsEnabled], [false, false]);
    await e.call("me", { method: "DELETE" });
  } finally {
    await c.call("me", { method: "DELETE" });
    await d.call("me", { method: "DELETE" });
  }
});
test("a very long talk opens at its newest part, oldest first", async () => {
  const conversation = crypto.randomUUID();
  await a.call("me", { method: "PATCH", json: { voice: "calm" } }); // So that there is a person, also when this runs alone.
  sql(`insert into conversations (id, user_id) values ('${conversation}', '${a.id}');
    insert into turns (id, conversation_id, user_id, local_day, local_hour, request_text, transcript, reply, delivery, created_at)
    select gen_random_uuid(), '${conversation}', '${a.id}', '2026-01-01', 9, 'number ' || n, '', 'ok', 'even', now() - interval '1 day' + n * interval '1 second' from generate_series(1, 230) n`);
  const list = await a.json(`turns?conversation=${conversation}`);
  assert.deepEqual([list.length, list[0].request, list.at(-1).request], [200, "number 31", "number 230"]);
  await a.call(`conversations/${conversation}`, { method: "DELETE" });
});
test("one message at a time for each person, and the next one waits its turn", async () => {
  const started = Date.now();
  const both = await Promise.all([turn(a, { text: "hello one" }), turn(a, { text: "hello two" })]);
  assert.deepEqual(both.map((item) => item.last.type), ["saved", "saved"]);
  const [one, two] = (await astraCalls()).slice(-2);
  assert.ok(two.at - one.at > 900, `asked ${two.at - one.at} ms apart, so together`);
  assert.ok(Date.now() - started < 40_000);
});
test("what is held back covers the most it can cost, and a cost nobody reported counts in full", async () => {
  const c = await guest();
  try {
    const spent = () => Number(sql(`select coalesce(sum(micro_usd), 0) from daily_usage where user_id='${c.id}'`));
    const id = crypto.randomUUID();
    const running = turn(c, { id, text: "slow hello" });
    await new Promise((resolve) => setTimeout(resolve, 1500));
    const held = Number(sql(`select reserved from turn_claims where turn_id='${id}'`));
    assert.equal(spent(), held);
    const asked = (await astraCalls()).at(-1);
    assert.ok(held >= asked.most * 40 + asked.size / 4 * 8, `held ${held} for up to ${asked.most} tokens`);
    await running;
    assert.equal(spent(), Number(sql(`select sum(micro_usd) from usage_ledger where user_id='${c.id}'`)), "settled at what it cost");
    assert.ok(spent() < held);
    const before = spent();
    assert.equal((await turn(c, { text: "broken off" })).last.type, "error");
    assert.ok(spent() - before >= asked.most * 40, `a reply that broke off counted as ${spent() - before}`);
    assert.match(sql(`select string_agg(service, '|') from usage_ledger where user_id='${c.id}'`), /not reported/);
  } finally {
    await c.call("me", { method: "DELETE" });
  }
});
test("five requests at once for everyone, and never past the money", async () => {
  const people = await Promise.all(Array.from({ length: 7 }, guest));
  try {
    const all = Promise.all(people.map((who) => turn(who, { text: "slow hello" })));
    let most = 0;
    let done = false;
    void all.finally(() => (done = true));
    while (!done) {
      most = Math.max(most, Number(sql("select count(*) from turn_claims where claimed_at > now() - interval '300 seconds' and work <> 'none'")));
      await new Promise((resolve) => setTimeout(resolve, 400));
    }
    assert.deepEqual([...new Set((await all).map((item) => item.last.type))], ["saved"]);
    assert.equal(most, 5);
  } finally {
    await Promise.all(people.map((who) => who.call("me", { method: "DELETE" })));
  }
});
test("bad input is refused", async () => {
  const bad = (json) => a.call("media/init", { method: "POST", json }).then((response) => response.status);
  const good = { id: crypto.randomUUID(), kind: "audio", type: "audio/mp4", bytes: 10, seconds: 1 };
  assert.equal(await bad({ ...good, type: "text/html" }), 400);
  assert.equal(await bad({ ...good, seconds: 5000 }), 400);
  assert.equal(await bad({ ...good, bytes: 99e6 }), 400);
  assert.equal((await turn(a)).status, 400);
  assert.equal((await turn(a, { text: "x".repeat(4001) })).status, 400);
  assert.equal((await turn(a, { media: [crypto.randomUUID()] })).status, 400);
  assert.equal((await turn(a, { media: [piano.turn.media[0].id], text: "again" })).status, 400);
  // Claims to be an upload that never arrived.
  const id = crypto.randomUUID();
  await a.call("media/init", { method: "POST", json: { ...good, id } });
  assert.equal((await a.call("media/complete", { method: "POST", json: { id } })).status, 409);
  await a.call(`media/${id}`, { method: "DELETE" });
});
test("one person can never reach another's things", async () => {
  const id = piano.turn.id;
  const mediaId = piano.turn.media[0].id;
  const memory = (await a.json("memories"))[0].id;
  const tries = {
    "read turn": [`turns/${id}`, {}], "delete turn": [`turns/${id}`, { method: "DELETE" }], feedback: [`turns/${id}/feedback`, { method: "POST", json: { helpful: true } }],
    "play media": [`media/${mediaId}`, {}], "delete media": [`media/${mediaId}`, { method: "DELETE" }], "edit memory": [`memories/${memory}`, { method: "PATCH", json: { content: "x" } }],
    "delete memory": [`memories/${memory}`, { method: "DELETE" }], "delete talk": [`conversations/${piano.turn.conversationId}`, { method: "DELETE" }],
  };
  for (const [name, [path, init]] of Object.entries(tries)) assert.equal((await b.call(path, init)).status, 404, name);
  assert.deepEqual(await b.json(`turns?conversation=${piano.turn.conversationId}`), []);
  assert.equal((await turn(b, { text: "x", media: [mediaId] })).status, 400, "use media");
  assert.equal((await turn(b, { text: "hello", conversation: piano.turn.conversationId })).last.type, "error", "join talk");
  assert.equal((await turn(b, { id, text: "hello" })).status !== 200 || (await b.call(`turns/${id}`)).status, 404, "reuse turn id");
  assert.equal((await fetch(`${APP}/api/turns/${id}`)).status, 401, "signed out");
  // Straight to the database with a real person's token.
  for (const table of ["turns", "memories", "media_assets", "turn_claims"]) {
    const response = await fetch(`${SUPABASE}/rest/v1/${table}?select=*`, { headers: { apikey: PUBLIC, authorization: `Bearer ${a.token}` } });
    assert.ok(response.status >= 400, `${table} is closed`);
  }
  for (const [name, body] of Object.entries({ read_jobs: { p_hide: 1, p_count: 1 }, hold_job: { p_id: 1, p_read: 1, p_seconds: 1 }, finish_job: { p_id: 1 }, queue_run: { p_run: id }, jobs_ready: {}, recover_runs: {} })) {
    const rpc = await fetch(`${SUPABASE}/rest/v1/rpc/${name}`, { method: "POST", headers: { apikey: PUBLIC, authorization: `Bearer ${a.token}`, "content-type": "application/json" }, body: JSON.stringify(body) });
    assert.equal(rpc.status, 403, `${name} is closed`);
  }
});
test("limits hold when requests arrive together", async () => {
  sql(`insert into daily_usage (user_id, day, turns) values ('${b.id}', (now() at time zone 'utc')::date, 38) on conflict (user_id, day) do update set turns = 38, micro_usd = 0`);
  const results = await Promise.all(Array.from({ length: 6 }, () => turn(b, { text: "hello" })));
  // One at a time, so some hear it right away and some after they waited.
  assert.equal(results.filter((result) => result.last?.type === "saved").length, 2);
  assert.equal(results.filter((result) => result.status === 429 || result.last?.code === "limit").length, 4);
  sql(`update daily_usage set turns = 0, micro_usd = 1990000 where user_id='${b.id}'`);
  assert.equal((await turn(b, { text: "hello" })).status, 429, "money limit");
  // Everyone together: $100 a day. Someone else has used nearly all of it, so even a new person has to wait.
  const c = await guest();
  const others = Number(sql(`select coalesce(sum(micro_usd), 0) from daily_usage where day = (now() at time zone 'utc')::date and user_id <> '${b.id}'`));
  const all = (amount) => sql(`update daily_usage set micro_usd = ${amount - others} where user_id='${b.id}'`);
  try {
    all(99_950_000);
    assert.equal((await turn(c, { text: "hello" })).status, 429, "the whole app's limit");
    all(98_000_000);
    assert.equal((await turn(c, { text: "hello" })).status, 200, "just under it");
  } finally {
    await c.call("me", { method: "DELETE" });
  }
});
test("feedback, memory edits, export, cleanup", async () => {
  await a.call(`turns/${piano.turn.id}/feedback`, { method: "POST", json: { helpful: false, note: "too short" } });
  assert.equal((await a.json(`turns/${piano.turn.id}`)).turn.helpful, false);
  const [memory] = await a.json("memories");
  assert.equal((await a.json(`memories/${memory.id}`, { method: "PATCH", json: { content: "I play piano", enabled: false } })).enabled, false);
  const all = await a.json("me/export");
  assert.ok(all.turns.length > 3 && all.media_assets[0].link && all.usage_ledger.length > 3);
  assert.ok(!JSON.stringify(all).includes(b.id));
  // Swept once a day, so whatever waits for a retry is gone within about a day.
  const [orphan, fresh] = [await upload(a, "a.m4a", "audio", "audio/mp4", 4), await upload(a, "a.m4a", "audio", "audio/mp4", 4)];
  sql(`update media_assets set created_at = now() - interval '3 hours' where id='${orphan.id}'`);
  const lost = await upload(a, "a.m4a", "audio", "audio/mp4", 4);
  sql(`delete from media_assets where id='${lost.id}'; update storage.objects set created_at = now() - interval '3 hours' where name='${lost.path}'`);
  const kept = sql(`select count(*) from storage.objects o where exists (select 1 from media_assets m where m.path = o.name and m.turn_id is not null) or exists (select 1 from creations c where c.path = o.name)`);
  assert.equal((await fetch(`${APP}/api/cleanup`)).status, 401);
  for (const headers of [{}, { authorization: `Bearer ${CRON_SECRET}x` }]) assert.equal((await fetch(`${APP}/api/queue`, { headers })).status, 401);
  assert.equal(typeof (await (await fetch(`${APP}/api/queue`, { headers: { authorization: `Bearer ${CRON_SECRET}` } })).json()).jobs, "number");
  assert.ok((await (await fetch(`${APP}/api/cleanup`, { headers: { authorization: `Bearer ${CRON_SECRET}` } })).json()).removed >= 1);
  assert.equal(sql(`select count(*) from storage.objects where name='${orphan.path}'`), "0");
  assert.equal(sql(`select count(*) from storage.objects where name='${fresh.path}'`), "1", "one just sent can still be tried again");
  assert.equal(sql(`select count(*) from storage.objects where name='${lost.path}'`), "0", "a file whose row is gone");
  assert.equal(sql(`select count(*) from storage.objects o where exists (select 1 from media_assets m where m.path = o.name and m.turn_id is not null) or exists (select 1 from creations c where c.path = o.name)`), kept, "nothing that belongs to a talk");
});
test("a guest who has been away for 90 days is deleted with everything; nobody else is", async () => {
  const people = {};
  for (const name of ["away", "nearly", "visited", "email", "stale"]) people[name] = await guest();
  const { away, nearly, visited, email, stale } = people;
  const back = (who, days) => sql(`update auth.users set created_at = now() - interval '${days} days', last_sign_in_at = now() - interval '${days} days' where id='${who.id}';
    update auth.sessions set created_at = now() - interval '${days} days', updated_at = now() - interval '${days} days', refreshed_at = now() - interval '${days} days' where user_id='${who.id}';
    update turns set created_at = now() - interval '${days} days' where user_id='${who.id}'`);
  const files = (path) => sql(`select count(*) from storage.objects where name='${path}'`);
  const there = (who) => sql(`select count(*) from auth.users where id='${who.id}'`);
  try {
    const media = {};
    for (const who of [away, visited, email]) {
      media[who.id] = await upload(who, "a.m4a", "audio", "audio/mp4", 4);
      assert.equal((await turn(who, { text: "piano", media: [media[who.id].id] })).status, 200);
    }
    // What a merge leaves when its last step fails: a guest with nothing, whose folder holds a recording that now belongs to an account.
    const moved = await upload(stale, "a.m4a", "audio", "audio/mp4", 4);
    assert.equal((await turn(stale, { text: "piano", media: [moved.id] })).status, 200);
    sql(`select merge_user('${stale.id}', '${email.id}')`);
    for (const who of [away, visited, email, stale]) back(who, 200);
    back(nearly, 89);
    sql(`update auth.users set is_anonymous = false, email = 'kept-${email.id}@example.com' where id='${email.id}'; update auth.sessions set refreshed_at = now() - interval '2 days' where user_id='${visited.id}'`);
    const said = await (await fetch(`${APP}/api/cleanup`, { headers: { authorization: `Bearer ${CRON_SECRET}` } })).json();
    assert.equal(said.guests, 2);
    assert.deepEqual([away, stale, nearly, visited, email].map(there), ["0", "0", "1", "1", "1"]);
    assert.equal(files(media[away.id].path), "0");
    const tables = sql("select table_name from information_schema.columns where table_schema='public' and column_name='user_id'").split("\n");
    assert.equal(sql(tables.map((table) => `select '${table}' where exists (select 1 from ${table} where user_id='${away.id}')`).join(" union all ")), "");
    for (const kept of [media[visited.id], media[email.id], moved]) assert.equal(files(kept.path), "1");
    assert.equal((await away.call("me")).status, 401);
  } finally {
    for (const who of [nearly, visited, email]) await who.call("me", { method: "DELETE" });
  }
});
test("opening Patterns asks no AI anything and costs nothing", async () => {
  const c = await guest();
  try {
    for (let at = 0; at < 6; at++) assert.equal((await turn(c, { text: "hello" })).status, 200);
    const before = [(await (await fetch(`${STAND_IN}/calls`)).json()).length, sql(`select micro_usd from daily_usage where user_id='${c.id}'`)];
    for (const path of ["patterns?period=week", "patterns?period=month", "patterns?period=all", "activities/personal_conversation?period=all"]) assert.ok([200, 404].includes((await c.call(path)).status), path);
    await new Promise((done) => setTimeout(done, 1500));
    assert.deepEqual([(await (await fetch(`${STAND_IN}/calls`)).json()).length, sql(`select micro_usd from daily_usage where user_id='${c.id}'`)], before);
  } finally {
    await c.call("me", { method: "DELETE" });
  }
});
test("deleting a turn takes everything made from it", async () => {
  assert.equal((await a.call(`turns/${piano.turn.id}`, { method: "DELETE" })).status, 200);
  for (const table of ["activities", "observations", "analysis_runs", "media_assets"]) assert.equal(sql(`select count(*) from ${table} where turn_id='${piano.turn.id}'`), "0", table);
  assert.equal(sql(`select count(*) from memories where source_turn_id='${piano.turn.id}'`), "0");
  assert.equal(sql(`select count(*) from storage.objects where name like '%${piano.turn.media[0].id}%'`), "0");
});
test("deleting an account leaves nothing", async () => {
  for (const who of [a, b]) {
    assert.equal((await who.call("me", { method: "DELETE" })).status, 200);
    const tables = sql("select table_name from information_schema.columns where table_schema='public' and column_name='user_id'").split("\n");
    // In one go: many slow checks would outlast the server's idle connection, and the next request would use a closed one.
    assert.equal(sql(tables.map((table) => `select '${table}' where exists (select 1 from ${table} where user_id='${who.id}')`).join(" union all ")), "");
    assert.equal(sql(`select count(*) from storage.objects where name like '${who.id}/%'`), "0");
    assert.equal(sql(`select count(*) from auth.users where id='${who.id}'`), "0");
  }
});

let failed = 0;
const only = process.argv[2]; // Part of a name, to run only those.
for (const [name, work] of tests.filter(([name]) => !only || name.includes(only))) {
  try {
    await work();
    console.log("ok  ", name);
  } catch (error) {
    failed++;
    console.log("FAIL", name, "\n     ", `${error.stack}${error.cause ? `\ncause: ${error.cause}` : ""}`.split("\n").slice(0, 12).join("\n      "));
  }
}
await Promise.all([a, b].map((who) => who.call("me", { method: "DELETE" }).catch(() => {})));
rmSync(folder, { recursive: true, force: true });
console.log(failed ? `${failed} failed` : `all ${only ? "chosen" : tests.length} passed`);
process.exitCode = failed ? 1 : 0;
