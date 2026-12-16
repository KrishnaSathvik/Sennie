// Live calls, without sound and without cost: the local app for tests (3002), Supabase and the stand-in. Makes guests and deletes them.
// node --env-file=.env.development.local tests/live.mjs          Takes about four and a half minutes, because one call is as long as that.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mustUse } from "./which-ai.mjs";

const { NEXT_PUBLIC_SUPABASE_URL: SUPABASE, NEXT_PUBLIC_SUPABASE_KEY: PUBLIC } = process.env;
const APP = process.env.APP_URL ?? "http://localhost:3002";
const STAND_IN = process.env.STAND_IN_URL ?? "http://127.0.0.1:4010";
assert.match(SUPABASE, /127\.0\.0\.1|localhost/, "only ever run this against a local database");
await mustUse(APP, STAND_IN);
const sql = (query) => execFileSync("docker", ["exec", "-i", "supabase_db_lilt", "psql", "-U", "postgres", "-tA", "-v", "ON_ERROR_STOP=1"], { input: query, stdio: ["pipe", "pipe", "pipe"] }).toString().trim();
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const calls = async (service) => (await (await fetch(`${STAND_IN}/calls`)).json()).filter((call) => call.service === service);

const guests = [];
const open = new Set();
async function guest() {
  const body = await (await fetch(`${SUPABASE}/auth/v1/signup`, { method: "POST", headers: { apikey: PUBLIC, "content-type": "application/json" }, body: "{}" })).json();
  const call = (path, init = {}) => fetch(`${APP}/api/${path}`, { ...init, headers: { authorization: `Bearer ${body.access_token}`, "content-type": "application/json" }, body: init.json === undefined ? undefined : JSON.stringify(init.json) });
  const who = { id: body.user.id, call };
  guests.push(who);
  return who;
}

/** A browser in a call: it asks, joins, reads along, and asks again when it is told to. */
async function ring(who, more = {}) {
  const about = { conversation: crypto.randomUUID(), zone: "America/Chicago", private: false, earlier: [], before: [], made: [], ...more };
  const stop = new AbortController();
  const talk = { about, events: [], passes: [], session: null, page: null, done: null, stop };
  const follow = async (how) => {
    const response = await who.call("live", { method: "POST", json: { ...about, ...how }, signal: stop.signal });
    assert.equal(response.status, 200, await (response.ok ? "" : response.text()));
    let rest = "";
    let next = null;
    for await (const part of response.body.pipeThrough(new TextDecoderStream())) {
      const lines = (rest + part).split("\n");
      rest = lines.pop();
      for (const event of lines.map((line) => JSON.parse(line))) {
        talk.events.push(event);
        if (event.type === "answer") {
          talk.session = event.answer.split(" ")[1];
          talk.page = new WebSocket(`${STAND_IN.replace("http", "ws")}/v1/live/sessions/${talk.session}/pretend`);
          await new Promise((resolve, reject) => (talk.page.addEventListener("open", resolve), talk.page.addEventListener("error", reject)));
        } else if (event.type === "again") {
          talk.passes.push(event.pass);
          next = follow({ pass: event.pass });
        }
      }
    }
    await next;
  };
  open.add(talk);
  talk.done = follow({ offer: "v=0 pretend" }).catch((error) => {
    if (!stop.signal.aborted) throw error;
  });
  talk.done.catch(() => {});
  talk.say = async (words) => assert.equal((await fetch(`${STAND_IN}/live/say`, { method: "POST", headers: { authorization: "Bearer stand-in" }, body: JSON.stringify({ session: talk.session, words }) })).status, 200);
  talk.of = (type) => talk.events.filter((event) => event.type === type);
  talk.until = async (what, seconds = 60) => {
    for (const end = Date.now() + seconds * 1000; Date.now() < end; await wait(100)) if (what()) return;
    assert.fail(`waited ${seconds} s in vain, with ${JSON.stringify(talk.events).slice(0, 1500)}`);
  };
  talk.saved = (count, seconds) => talk.until(() => talk.of("saved").length >= count, seconds);
  talk.end = async () => {
    talk.page.send(JSON.stringify({ type: "session.close" }));
    await talk.done;
    return talk.events.at(-1);
  };
  await talk.until(() => talk.session && talk.page?.readyState === 1, 90);
  return talk;
}
const told = async () => (await calls("live told")).map((call) => call.content).join("\n");

/** The calls that were kept, with how many messages each has. */
const callsOf = (who) => JSON.parse(sql(`select coalesce(json_agg(json_build_object('id', c.id, 'seconds', c.seconds, 'messages', (select count(*) from turns where call_id = c.id)) order by c.created_at), '[]') from calls c where user_id='${who.id}'`));

const tests = [];
const test = (name, work) => tests.push([name, work]);

test("the voice and Astra behind it know the same about the app, and how it is set", async () => {
  const a = await guest();
  const talk = await ring(a, { private: true });
  const voice = (await calls("live")).at(-1);
  assert.match(voice.instructions, /What you know about yourself and this app/);
  assert.match(voice.input[0].content[0].text, /This is a live voice call/);
  assert.match(voice.input[0].content[0].text, /conversation is private/);
  await talk.say("Please look up the tide times");
  await talk.saved(1);
  const behind = (await calls("astra")).filter((call) => call.name === "turn").at(-1);
  assert.match(behind.text, /This is a live voice call/);
  const known = (text) => /What you know about yourself[^]*?in this conversation\./.exec(text)[0];
  assert.equal(known(behind.instructions), known(voice.instructions));
  await talk.end();
});

test("small talk is answered by the voice and saved in order, as text", async () => {
  const a = await guest();
  const talk = await ring(a);
  await talk.say("Good morning to you");
  await wait(2500);
  await talk.say("I slept rather well");
  await wait(1500);
  assert.equal((await talk.end()).why, "ended");
  assert.deepEqual(talk.of("saved").map(({ turn }) => turn.transcript), ["Good morning to you", "I slept rather well"]);
  assert.match(talk.of("saved")[0].turn.reply, /^Mm, Good morning to you\./);
  assert.equal(sql(`select count(*) from turns where conversation_id='${talk.about.conversation}'`), "2");
  assert.equal(sql(`select count(*) from memories where user_id='${a.id}'`), "0");
  assert.equal(sql(`select count(*) from turn_claims where user_id='${a.id}'`), "0", "nothing is left held");
  const seconds = Number(sql(`select coalesce(sum(micro_usd), 0) from usage_ledger where user_id='${a.id}'`));
  assert.ok(seconds >= 12_500 && seconds < 40_000, `${seconds}`); // At least 15 seconds are paid for.
  const [call] = callsOf(a);
  assert.equal(call.messages, 2);
  assert.ok(call.seconds > 2 && call.seconds < 40, `${call.seconds} is how long it lasted, not what was paid for`);
});

test("Astra answers what matters, knows the talk, and makes things", async () => {
  const a = await guest();
  const talk = await ring(a);
  await talk.say("My teacher is called Ines");
  await wait(2500);
  await talk.say("Please look up advice for painting lakes");
  await talk.saved(2);
  const [first, second] = talk.of("saved").map(({ turn }) => turn);
  assert.equal(first.transcript, "My teacher is called Ines");
  assert.equal(second.transcript, "Please look up advice for painting lakes");
  assert.ok(second.sources.length > 0);
  assert.ok(talk.of("working").some((event) => event.stage === "researching"));
  await talk.until(() => talk.of("working").at(-1).stage === null);
  const asked = (await calls("astra")).at(-1).text;
  assert.match(asked, /teacher is called Ines/);
  assert.match(asked, /They said: Please look up/);
  assert.ok((await calls("live told")).filter((call) => call.type === "session.commentary.append").map((call) => call.content).join(" ").endsWith(second.reply), "the voice was given the answer");
  await talk.end();
  const again = await ring(a, { conversation: talk.about.conversation });
  assert.match(JSON.stringify((await calls("live")).at(-1).input), /teacher is called Ines/, "the next call goes on from this one");
  await again.end();
});

test("a sentence that goes on after it was handed over is answered whole, and saved once", async () => {
  const talk = await ring(await guest());
  await talk.say("Please look up violins and more about their strings");
  await talk.until(() => talk.of("saved").length > 0 && talk.of("working").at(-1).stage === null);
  await talk.end();
  const words = talk.of("saved").map(({ turn }) => turn.transcript).join(" ");
  assert.equal(words, "Please look up violins and more about their strings");
});

test("danger: the numbers at once, then the careful answer word for word", async () => {
  const talk = await ring(await guest());
  await talk.say("I am in a crisis tonight");
  await talk.saved(1);
  await talk.end();
  assert.equal(talk.of("help")[0].danger, "self");
  assert.equal(talk.of("help")[0].country, "US");
  const { turn } = talk.of("saved")[0];
  assert.equal(turn.danger, "self");
  assert.ok((await told()).includes(`<say>${turn.reply.slice(0, 20)}`), "read exactly as it was written");
  assert.equal(sql(`select sensitive from turns where id='${turn.id}'`), "t");
});

test("danger the voice missed is caught by the watcher", async () => {
  const talk = await ring(await guest());
  await talk.say("The pills are beside me");
  await talk.saved(1);
  await talk.end();
  assert.equal(talk.of("help")[0].danger, "self");
  assert.equal(talk.of("saved").length, 1);
  assert.equal(talk.of("saved")[0].turn.transcript, "The pills are beside me");
  assert.match((await calls("live told")).at(-1).content, /<say>/);
});

test("OpenAI ends the call over what was said: they still get the numbers and a whole, careful answer", async () => {
  const talk = await ring(await guest());
  await talk.say("I am in a crisis and the voice refuses");
  await talk.done;
  assert.equal(talk.events.at(-1).why, "stopped");
  assert.equal(talk.of("help")[0].danger, "self");
  assert.equal(talk.of("saved").length, 1);
  const { turn } = talk.of("saved")[0];
  assert.equal(turn.transcript, "I am in a crisis and the voice refuses");
  assert.equal(turn.danger, "self");
  assert.ok(turn.reply.length > 40 && !turn.reply.includes("["), turn.reply);
  const calm = await ring(await guest());
  await calm.say("Only a story, but the voice refuses");
  await calm.done;
  assert.equal(calm.events.at(-1).why, "stopped");
  assert.equal(calm.of("saved")[0].turn.reply, "I'm here with you,");
});

test("when the watcher cannot say, the talk goes on and is left alone afterwards", async () => {
  const talk = await ring(await guest());
  await talk.say("There is nobody watching here");
  await wait(1500);
  await talk.end();
  const { turn } = talk.of("saved")[0];
  assert.equal(turn.danger, null);
  assert.equal(sql(`select sensitive from turns where id='${turn.id}'`), "t");
});

test("a private call keeps nothing, and knows what the page brought", async () => {
  const a = await guest();
  const talk = await ring(a, { private: true, earlier: [{ you: "My cat is called Pomelo", lilt: "Nice." }] });
  assert.match(JSON.stringify((await calls("live")).at(-1).input), /Pomelo/);
  await talk.say("She is seven now");
  await wait(2500);
  await talk.say("Please look up cats");
  await talk.saved(2);
  await talk.end();
  assert.equal(talk.of("saved").length, 2);
  for (const table of ["turns", "memories", "activities", "goals", "calls"]) assert.equal(sql(`select count(*) from ${table} where user_id='${a.id}'`), "0", table);
});

test("the line breaks, or the page is closed: what was said is saved and nothing goes on costing", async () => {
  const a = await guest();
  const lost = await ring(a);
  await lost.say("One thing before it breaks");
  await wait(1500);
  await lost.say("stop listening");
  await lost.done;
  assert.equal(lost.events.at(-1).why, "failed");
  assert.ok(lost.of("saved").length >= 1);
  const gone = await ring(a);
  await gone.say("And then I close the page");
  await wait(1500);
  const before = (await calls("live end")).length;
  gone.stop.abort();
  for (let tries = 0; tries < 50 && (await calls("live end")).length === before; tries++) await wait(200);
  assert.equal((await calls("live end")).at(-1).reason, "close_requested");
  for (let tries = 0; tries < 50 && sql(`select count(*) from turn_claims where user_id='${a.id}'`) !== "0"; tries++) await wait(200);
  assert.equal(sql(`select count(*) from turns where conversation_id='${gone.about.conversation}'`), "1");
  const kept = callsOf(a);
  assert.equal(kept.length, 2);
  assert.ok(kept.every((call) => call.seconds > 1 && call.seconds < 30), JSON.stringify(kept));
});

test("today's money: no call without it, and a goodbye when it runs out on the way", async () => {
  const a = await guest();
  const spend = (amount) => sql(`insert into daily_usage (user_id, day, turns, micro_usd) values ('${a.id}', (now() at time zone 'utc')::date, 0, ${amount}) on conflict (user_id, day) do update set micro_usd = ${amount}`);
  const limit = 2_000_000; // The test app allows this much, see scripts/dev.mjs.
  const talk = await ring(a);
  spend(limit);
  await talk.say("Are you still there with me");
  await talk.until(() => talk.of("over").length > 0, 60);
  assert.equal(talk.of("over")[0].why, "limit");
  assert.match(await told(), /all the talking we can do today/);
  spend(limit);
  const none = await a.call("live", { method: "POST", json: { ...talk.about, offer: "v=0" } });
  assert.equal(JSON.parse((await none.text()).trim().split("\n").at(-1)).why, "limit");
});

test("nobody takes over a call that is not theirs, and wrong requests are refused", async () => {
  const [a, b] = [await guest(), await guest()];
  const about = { conversation: crypto.randomUUID(), zone: "America/Chicago", private: false };
  const text = Buffer.from(JSON.stringify({ session: "live_1", user: b.id, conversation: about.conversation, private: false, claim: crypto.randomUUID(), seconds: 1, you: 0, lilt: 0, danger: false, until: Date.now() + 60_000 })).toString("base64url");
  for (const json of [{ ...about, pass: `${text}.AAAA` }, { ...about, pass: "nonsense" }, about, { ...about, offer: "v=0", pass: "both" }]) assert.equal((await a.call("live", { method: "POST", json })).status, 400);
  assert.equal((await fetch(`${APP}/api/live`, { method: "POST", body: "{}" })).status, 401);
});

test("ninety quiet seconds end it", async () => {
  const talk = await ring(await guest());
  const began = Date.now();
  await talk.until(() => talk.of("over").length > 0, 120);
  assert.equal(talk.of("over")[0].why, "quiet");
  assert.ok(Date.now() - began > 85_000);
});

test("a long call moves to another request without anyone noticing", async () => {
  const [a, b] = [await guest(), await guest()];
  const talk = await ring(a);
  const said = [];
  for (let at = 0; talk.passes.length === 0; at++) {
    assert.ok(at < 40, "it never moved");
    said.push(`This is thing number ${at}`);
    await talk.say(said.at(-1));
    await wait(9000);
  }
  const pass = talk.passes[0];
  assert.equal((await b.call("live", { method: "POST", json: { ...talk.about, pass } })).status, 400, "someone else's call");
  said.push("And this is after the move");
  await talk.say(said.at(-1));
  await wait(2500);
  assert.equal((await talk.end()).why, "ended");
  assert.deepEqual(talk.of("saved").map(({ turn }) => turn.transcript), said, "nothing is lost or saved twice");
  const [call, ...more] = callsOf(a);
  assert.deepEqual([more.length, call.messages], [0, said.length], "still one call");
  assert.ok(call.seconds > 225 && call.seconds < 310, `${call.seconds}`);
  const paid = Number(sql(`select coalesce(sum(micro_usd), 0) from usage_ledger where user_id='${a.id}' and service='gpt-live-1.1'`));
  assert.ok(paid > 190_000 && paid < 260_000, `${paid}`);
});

const only = process.argv[2];
const chosen = tests.filter(([name]) => !only || name.includes(only));
// The stand-in writes down what each call was told in one list, so only the two long ones run side by side, at the end.
sql("delete from network_usage");
let failed = 0;
let together = false;
const run = async ([name, work]) => {
  try {
    await work();
    console.log(`ok    ${name}`);
  } catch (error) {
    failed++;
    console.log(`FAIL  ${name}\n${error.stack}`);
  }
  if (!together) for (const talk of open) talk.stop.abort(); // One that failed leaves its call open.
};
for (const one of chosen.filter(([name]) => !/^(ninety|a long call)/.test(name))) await run(one);
together = true;
await Promise.all(chosen.filter(([name]) => /^(ninety|a long call)/.test(name)).map(run));
for (const who of guests) await who.call("me", { method: "DELETE", json: {} }).catch(() => {});
sql(`delete from auth.users where id in (${guests.map(({ id }) => `'${id}'`).join(",") || "null"})`);
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
