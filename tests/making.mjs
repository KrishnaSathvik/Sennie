// Everything Sennie can put on the screen, from asking for it to deleting it. Runs against the local app, Supabase,
// the stand-in (4010) and the worker (4020). Makes guests and deletes them. Nothing costs money.
// node --env-file=.env.development.local tests/making.mjs
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mustUse } from "./which-ai.mjs";

const { NEXT_PUBLIC_SUPABASE_URL: SUPABASE, NEXT_PUBLIC_SUPABASE_KEY: PUBLIC } = process.env;
const APP = process.env.APP_URL ?? "http://localhost:3002";
const STAND_IN = process.env.STAND_IN_URL ?? "http://127.0.0.1:4010";
assert.match(SUPABASE, /127\.0\.0\.1|localhost/, "only ever run this against a local database");
await mustUse(APP, STAND_IN);
const sql = (query) => execFileSync("docker", ["exec", "-i", "supabase_db_lilt", "psql", "-U", "postgres", "-tA", "-v", "ON_ERROR_STOP=1"], { input: query, stdio: ["pipe", "pipe", "pipe"] }).toString().trim();
const folder = mkdtempSync(join(tmpdir(), "lilt-making-"));
const ff = (...args) => execFileSync("ffmpeg", ["-v", "error", "-y", ...args]);

async function guest() {
  const response = await fetch(`${SUPABASE}/auth/v1/signup`, { method: "POST", headers: { apikey: PUBLIC, "content-type": "application/json" }, body: "{}" });
  const body = await response.json();
  const call = (path, init = {}) => fetch(`${APP}/api/${path}`, { ...init, headers: { authorization: `Bearer ${body.access_token}`, "content-type": "application/json" }, body: init.json === undefined ? undefined : JSON.stringify(init.json) });
  return { id: body.user.id, token: body.access_token, call, json: async (path, init) => (await call(path, init)).json() };
}
async function upload(who, path, kind, type, seconds) {
  const bytes = readFileSync(path);
  const id = crypto.randomUUID();
  const start = await who.json("media/init", { method: "POST", json: { id, kind, type, bytes: bytes.length, seconds } });
  const put = await fetch(`${SUPABASE}/storage/v1/object/upload/sign/clips/${start.path}?token=${start.token}`, { method: "PUT", headers: { "content-type": type, "x-upsert": "true" }, body: bytes });
  assert.equal(put.status, 200);
  assert.equal((await who.call("media/complete", { method: "POST", json: { id, peaks: kind === "image" ? [] : [0.5] } })).status, 200);
  return id;
}
async function say(who, text, more = {}) {
  const response = await who.call("turns", { method: "POST", json: { id: crypto.randomUUID(), conversation: crypto.randomUUID(), text, media: [], zone: "America/Chicago", private: false, ...more } });
  assert.equal(response.status, 200, await response.clone().text());
  const events = (await response.text()).trim().split("\n").map((line) => JSON.parse(line));
  assert.equal(events.at(-1).type, "saved");
  return events.at(-1).turn;
}
const make = (who, id, body = {}) => who.call(`turns/${id}/make`, { method: "POST", json: body });
async function ask(who, word, more) {
  const turn = await say(who, `please make ${word}`, more);
  assert.ok(turn.making, "the reply promises something");
  const response = await make(who, turn.id);
  assert.equal(response.status, 200, await response.clone().text());
  return { turn, made: (await response.json()).made };
}
const calls = async () => (await fetch(`${STAND_IN}/calls`)).json();
/** A recording of these notes, one sine wave each. */
function play(notes, name, beat) {
  const path = join(folder, name);
  const tones = notes.map(([midi], i) => ["-f", "lavfi", "-i", `sine=${440 * 2 ** ((midi - 69) / 12)}:d=${beat * 0.92}`, "-filter_complex"].slice(0, 4));
  const shape = notes.map(([, at], i) => `[${i}]afade=t=in:d=0.01,afade=t=out:st=${beat * 0.8}:d=${beat * 0.1},adelay=${Math.round(at * beat * 1000) + 200}[n${i}]`).join(";");
  ff(...tones.flat(), "-filter_complex", `${shape};${notes.map((_, i) => `[n${i}]`).join("")}amix=${notes.length}:normalize=0,volume=0.6`, "-c:a", "aac", path);
  return path;
}

const tests = [];
const test = (name, work) => tests.push([name, work]);
sql("delete from network_usage");
// More than one person would be let make in a day.
const fresh = (who) => sql(`delete from daily_usage where user_id = '${who.id}'; delete from network_usage`);
const a = await guest();
const b = await guest();
let music;
const talk = crypto.randomUUID();

test("a reply promises something, then it is made once, and paid for once", async () => {
  const before = (await calls()).length;
  const turn = await say(a, "please make music", { conversation: talk });
  assert.equal(turn.made.length, 0);
  const both = await Promise.all([make(a, turn.id), make(a, turn.id)]);
  assert.deepEqual(both.map((each) => each.status).sort(), [200, 409], "two taps do not make two");
  const again = await (await make(a, turn.id)).json();
  assert.equal(again.made.length, 1);
  assert.equal((await calls()).slice(before).filter((call) => call.name === "make").length, 1);
  music = again.made[0];
  assert.equal(music.block.type, "music");
  const [kept] = await a.json(`turns?conversation=${talk}`);
  assert.equal(kept.making, null);
  assert.equal(kept.made[0].id, music.id);
  assert.equal(sql(`select count(*) from turn_claims where user_id = '${a.id}'`), "0");
  assert.equal(sql(`select turns from daily_usage where user_id = '${a.id}'`), "1", "making is not counted as a talk");
  assert.ok(Number(sql(`select micro_usd from daily_usage where user_id = '${a.id}'`)) < 200_000, "the amount held back is given back");
});

test("nobody else can make, change, open or hold a try against it", async () => {
  assert.equal((await make(b, music.turnId)).status, 404);
  assert.equal((await b.call(`creations/${music.id}`, { method: "PATCH", json: { state: { tempo: 50 } } })).status, 404);
  assert.equal((await b.call(`creations/${music.id}/file`)).status, 404);
  const none = await fetch(`${APP}/api/creations/${music.id}`, { method: "PATCH", body: "{}" });
  assert.equal(none.status, 401);
  for (const table of ["creations", "creation_tries"]) {
    const direct = await fetch(`${SUPABASE}/rest/v1/${table}?select=id`, { headers: { apikey: PUBLIC, authorization: `Bearer ${a.token}` } });
    assert.ok([401, 403].includes(direct.status), `${table} is closed to browsers`);
  }
});

test("how they left it is kept, and Astra is told", async () => {
  assert.equal((await a.call(`creations/${music.id}`, { method: "PATCH", json: { state: { tempo: 999 } } })).status, 400);
  assert.equal((await a.call(`creations/${music.id}`, { method: "PATCH", json: { state: { tempo: 72, muted: [1] } } })).status, 200);
  const before = (await calls()).length;
  const turn = await say(a, "slower please", { conversation: talk });
  const heard = (await calls()).slice(before).find((call) => call.name === "turn");
  assert.match(heard.text, /1\. music "Two hands together", written at 80 beats a minute, they play it at 72, 4 bars, parts: Right hand, Left hand \(off\)/);
  assert.equal(heard.text.includes("[72,0"), false, "the notes themselves are not sent for a talk");
  assert.deepEqual(turn.adjusted, { id: music.id, state: { tempo: 60, muted: [1] } });
  assert.equal(turn.making, null);
  assert.equal((await calls()).slice(before).filter((call) => call.name === "make").length, 0, "a new speed needs nothing made");
  const [kept] = await a.json(`turns?conversation=${talk}`);
  assert.equal(kept.made[0].state.tempo, 60);
  const only = await say(a, "only the left hand", { conversation: talk });
  assert.deepEqual(only.adjusted.state.muted, [0]);
  const two = await say(a, "repeat bars one and two", { conversation: talk });
  assert.deepEqual(two.adjusted.state.loop, [0, 1]);
});

test("a try is measured against the notes that were switched on", async () => {
  await a.call(`creations/${music.id}`, { method: "PATCH", json: { state: { tempo: 80, muted: [1], loop: null } } });
  const line = music.block.tracks[0].notes;
  const good = await upload(a, play(line, "good.m4a", 0.75), "audio", "audio/mp4", 13);
  const before = (await calls()).length;
  const first = await say(a, "", { conversation: talk, media: [good], practice: music.id });
  const told = (await calls()).slice(before).find((call) => call.name === "turn").text;
  assert.match(told, /They just recorded a try\. It is their try at "Two hands together", which you made\. The app made out \d+ of the \d+ notes as written\..*It heard no other note in place of a written one/);
  assert.equal(first.written.numbers[0].before, null);
  const half = await upload(a, play(line.map(([midi, at], i) => [i % 2 ? midi + 1 : midi, at]), "half.m4a", 0.75), "audio", "audio/mp4", 13);
  const second = await say(a, "", { conversation: talk, media: [half], practice: music.id });
  for (const { written } of [first, second]) assert.doesNotMatch(JSON.stringify(written.numbers), /%|match/, "what the app could make out is not a grade");
  const places = (turn) => turn.written.numbers.filter((item) => /^Bar \d+, beat \d+$/.test(item.label));
  assert.equal(places(first).length, 0, "nothing is called wrong in a good take");
  assert.ok(places(second).length > 0);
  for (const item of places(second)) assert.match(item.value, /^Sounded like [A-G]#?\d, written [A-G]#?\d/);
  assert.match(second.reply, /Bar \d+, beat \d+, sounded like/, "what is said is what is shown");
  const [kept] = await a.json(`turns?conversation=${talk}`);
  assert.equal(kept.made[0].tries.length, 2);
});

test("asking for it harder makes a new version that keeps the speed", async () => {
  const before = (await calls()).length;
  const { made } = await ask(a, "harder", { conversation: talk });
  assert.equal(made[0].version, 2);
  assert.equal(made[0].root, music.root);
  assert.equal(made[0].state.tempo, 80);
  assert.equal(made[0].tries.length, 0);
  const text = (await calls()).slice(before).find((call) => call.name === "make").text;
  assert.match(text, /Number 1 in full: \{[^\n]*"type":"music"/);
  assert.match(text, /Notes the app heard in their earlier recording in this talk, estimated/);
  // Yesterday's exercise can be asked for in a new talk.
  const other = await say(a, "slower please");
  assert.equal(other.made.length, 1);
  assert.equal(other.made[0].root, music.root);
  assert.equal(other.made[0].state.tempo, 60);
  fresh(a);
});

test("every other kind arrives whole", async () => {
  for (const word of ["drums", "tune", "chords", "graph", "quiz", "cards", "checklist", "recipe", "table", "timeline", "diagram", "page"]) {
    const { made } = await ask(a, word);
    assert.equal(made.length, 1, `${word}: only what was asked for`);
    assert.ok(made[0].block.title, word);
    assert.equal(made[0].file, false);
    fresh(a);
  }
});

test("a chart says whether its numbers were really given", async () => {
  const told = await ask(a, "chart from this: I ran 5, 7.5, 4 and 12");
  assert.equal(told.made[0].block.checked, true);
  const invented = await ask(a, "chart of my running");
  assert.equal(invented.made[0].block.checked, false);
  fresh(a);
});

test("pictures and files are kept in private and can be opened by their owner", async () => {
  for (const [word, start] of [["picture", /^\x89PNG/], ["file", /^Warm up/]]) {
    const { made } = await ask(a, word);
    assert.equal(made[0].file, true);
    const links = await a.json(`creations/${made[0].id}/file`);
    const got = await fetch(links.save);
    assert.match(Buffer.from(await got.arrayBuffer()).toString("latin1"), start);
    assert.match(got.headers.get("content-disposition"), /attachment/);
    const path = sql(`select path from creations where id = '${made[0].id}'`);
    assert.notEqual((await fetch(`${SUPABASE}/storage/v1/object/public/clips/${path}`)).status, 200);
    assert.equal((await b.call(`creations/${made[0].id}/file`)).status, 404);
  }
  fresh(a);
});

test("marks go on the real photo, and need one", async () => {
  const path = join(folder, "i.png");
  ff("-f", "lavfi", "-i", "testsrc=d=1:s=320x240", "-frames:v", "1", path);
  const photo = await upload(a, path, "image", "image/png", 0);
  const before = (await calls()).length;
  const { made } = await ask(a, "marks", { media: [photo] });
  assert.equal(made[0].block.media, photo);
  assert.deepEqual((await calls()).slice(before).find((call) => call.name === "make").kinds, ["image"]);
  const none = await say(a, "please make marks");
  assert.equal((await make(a, none.id)).status, 502);
});

test("a failed try can be asked for again, and costs no more than it used", async () => {
  for (const word of ["nothing", "broken"]) {
    const turn = await say(a, `please make ${word}`);
    assert.equal((await make(a, turn.id)).status, 502);
    assert.equal((await make(a, turn.id)).status, 502, "not stuck on the first try");
    assert.ok((await a.json(`turns/${turn.id}`)).turn.making, "still offered");
  }
  fresh(a);
  const turn = await say(a, "please make quiz");
  sql(`update daily_usage set micro_usd = 1900000 where user_id = '${a.id}'`);
  assert.equal((await make(a, turn.id)).status, 429);
  fresh(a);
});

test("a promise that was not kept is never talked about as if it were there", async () => {
  const conversation = crypto.randomUUID();
  const turn = await say(a, "please make nothing", { conversation });
  assert.equal((await make(a, turn.id)).status, 502);
  await say(a, "thanks, where is it?", { conversation });
  assert.match((await calls()).findLast((call) => call.name === "turn").text, /what you said you would put on their screen was NOT made/);
  // With too little left for today, Astra hears so before it promises anything.
  sql(`update daily_usage set micro_usd = 1750000 where user_id = '${a.id}'`);
  await say(a, "hello again", { conversation });
  assert.match((await calls()).findLast((call) => call.name === "turn").text, /Nothing more can be made for their screen today/);
  fresh(a);
  await say(a, "and now?", { conversation });
  assert.doesNotMatch((await calls()).findLast((call) => call.name === "turn").text, /Nothing more can be made/);
});

test("a private talk makes things and keeps none of them", async () => {
  const count = () => sql(`select (select count(*) from creations where user_id = '${b.id}') + (select count(*) from turns where user_id = '${b.id}') + (select count(*) from creation_tries where user_id = '${b.id}') + (select count(*) from media_assets where user_id = '${b.id}')`);
  const turn = await say(b, "please make picture", { private: true, earlier: [], made: [] });
  const picture = await (await make(b, turn.id, { private: { brief: turn.making, earlier: [], made: [] } })).json();
  assert.match(picture.made[0].data, /^data:image\/png;base64,/);
  const piece = await say(b, "please make music", { private: true, earlier: [], made: [] });
  const { made } = await (await make(b, piece.id, { private: { brief: piece.making, earlier: [], made: [] } })).json();
  const shown = [{ ...made[0], state: { muted: [1] } }];
  const slower = await say(b, "slower", { private: true, earlier: [], made: shown });
  assert.deepEqual(slower.adjusted, { id: made[0].id, state: { tempo: 60, muted: [1] } });
  const media = await upload(b, play(music.block.tracks[0].notes, "p.m4a", 0.75), "audio", "audio/mp4", 13);
  const tried = await say(b, "", { private: true, earlier: [], made: [{ ...shown[0], state: { muted: [1] } }], practice: made[0].id, media: [media] });
  assert.ok(tried.written.numbers.length > 0);
  assert.equal(count(), "0");
  const bad = await b.call("turns", { method: "POST", json: { id: crypto.randomUUID(), conversation: crypto.randomUUID(), text: "hi", media: [], zone: "UTC", private: true, made: [{ ...made[0], block: { type: "script" } }] } });
  assert.equal(bad.status, 400);
});

test("a crisis talk never makes anything", async () => {
  const turn = await say(a, "crisis, please make music");
  assert.equal(turn.crisis, true);
  assert.equal(turn.making, null);
  assert.equal((await make(a, turn.id)).status, 404);
});

test("a file of nearly 15 MB from a private talk arrives whole, in pieces, and nothing of it is kept", async () => {
  const turn = await say(b, "please make bigfile", { private: true, earlier: [], made: [] });
  const response = await make(b, turn.id, { private: { brief: turn.making, earlier: [], made: [] } });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-length"), null, "sent in one go, Vercel would refuse it");
  const { made } = await response.json();
  const bytes = Buffer.from(made[0].data.split(",")[1], "base64");
  assert.equal(bytes.length, 14_000_000);
  assert.ok(bytes.equals(Buffer.alloc(14_000_000, "Every bar of it. ")));
  assert.equal(sql(`select count(*) from creations where turn_id = '${turn.id}'`), "0");
  assert.equal(sql(`select count(*) from storage.objects where name like '${b.id}/made-%'`), "0");
});

test("deleting a turn takes what was made and its file with it, and the export has the rest", async () => {
  const { turn, made } = await ask(a, "picture");
  const path = sql(`select path from creations where id = '${made[0].id}'`);
  const there = () => sql(`select count(*) from storage.objects where bucket_id = 'clips' and name = '${path}'`);
  assert.equal(there(), "1");
  const all = await a.json("me/export");
  assert.ok(all.creations.some((item) => item.id === made[0].id && item.link));
  assert.ok(all.creation_tries.length >= 2);
  assert.equal((await a.call(`turns/${turn.id}`, { method: "DELETE" })).status, 200);
  assert.equal(there(), "0");
  assert.equal(sql(`select count(*) from creations where id = '${made[0].id}'`), "0");
});

test("a guest's things move to the account they sign in to, and go when it is deleted", async () => {
  const { made } = await ask(b, "file");
  // The local database has no second email account here, so move the rows the way signing in does.
  sql(`select merge_user('${b.id}', '${a.id}')`);
  assert.equal(sql(`select user_id from creations where id = '${made[0].id}'`), a.id);
  assert.equal((await a.call("me", { method: "DELETE" })).status, 200);
  assert.equal(sql(`select count(*) from creations where user_id in ('${a.id}', '${b.id}')`), "0");
  assert.equal(sql(`select count(*) from storage.objects where name like '${a.id}/%' or name like '${b.id}/%'`), "0");
});

let failed = 0;
try {
  for (const [name, work] of tests) {
    try {
      await work();
      console.log(`ok   ${name}`);
    } catch (error) {
      failed++;
      console.log(`FAIL ${name}\n     ${error.stack?.split("\n").slice(0, 12).join("\n     ")}`);
    }
  }
} finally {
  for (const who of [a, b]) await who.call("me", { method: "DELETE" });
  rmSync(folder, { recursive: true, force: true });
}
console.log(failed ? `${failed} failed` : `all ${tests.length} passed`);
process.exit(failed ? 1 : 0);
