// Patterns and everything behind it, against the local app and Supabase. Makes two guests and deletes them.
// APP_URL=http://localhost:3002 node --env-file=.env.development.local tests/patterns-api.mjs
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mustUse } from "./which-ai.mjs";

const { NEXT_PUBLIC_SUPABASE_URL: SUPABASE, NEXT_PUBLIC_SUPABASE_KEY: PUBLIC } = process.env;
const APP = process.env.APP_URL ?? "http://localhost:3002";
assert.match(SUPABASE, /127\.0\.0\.1|localhost/, "only ever run this against a local database");
await mustUse(APP, process.env.STAND_IN_URL ?? "http://127.0.0.1:4010");
const sql = (query) => execFileSync("docker", ["exec", "-i", "supabase_db_lilt", "psql", "-U", "postgres", "-qtA", "-v", "ON_ERROR_STOP=1"], { input: query, stdio: ["pipe", "pipe", "pipe"] }).toString().trim();
const uuid = () => crypto.randomUUID();
const today = new Date().toISOString().slice(0, 10);
const ago = (days) => new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
const q = (value) => (value === null || value === undefined ? "null" : typeof value === "number" || typeof value === "boolean" ? String(value) : `'${String(value).replaceAll("'", "''")}'`);

async function guest() {
  const response = await fetch(`${SUPABASE}/auth/v1/signup`, { method: "POST", headers: { apikey: PUBLIC, "content-type": "application/json" }, body: "{}" });
  const body = await response.json();
  assert.ok(body.access_token, "guest sign-up failed");
  const call = async (path, method = "GET", json) => {
    const answer = await fetch(`${APP}/api/${path}`, { method, headers: { authorization: `Bearer ${body.access_token}`, "content-type": "application/json" }, body: json === undefined ? undefined : JSON.stringify(json) });
    const text = await answer.text();
    try { return { status: answer.status, body: JSON.parse(text) }; } catch { throw new Error(`${method} ${path}: ${answer.status} ${text.slice(0, 200)}`); }
  };
  return { id: body.user.id, call, token: body.access_token };
}

/** One saved turn with one recording and one activity, finished measuring. */
function seed(who, day, { kind = "personal_conversation", seconds = 60, target, project, language, measured = {}, quality = "valid", reference, topics = [], conversation = uuid(), media = "audio", excluded = false, run = "done", measure = run !== null } = {}) {
  const [turn, asset, activity] = [uuid(), uuid(), uuid()];
  const targetId = target && `(select id from practice_targets where user_id='${who.id}' and kind=${q(kind)} and lower(name)=lower(${q(target)}))`;
  const projectId = project && `(select id from projects where user_id='${who.id}' and lower(name)=lower(${q(project)}))`;
  sql(`begin;
    insert into conversations (id, user_id) values ('${conversation}', '${who.id}') on conflict do nothing;
    insert into turns (id, conversation_id, user_id, created_at, local_day, local_hour, seconds, transcript, reply, delivery)
      values ('${turn}', '${conversation}', '${who.id}', '${day}T00:00:01Z', '${day}', 0, ${seconds}, 'secret words', 'a reply', '');
    ${topics.map((topic) => `insert into turn_topics (turn_id, name) values ('${turn}', ${q(topic)});`).join("")}
    insert into media_assets (id, user_id, turn_id, kind, path, type, seconds, status) values ('${asset}', '${who.id}', '${turn}', '${media}', '${who.id}/${asset}', 'audio/mp4', ${seconds}, 'ready');
    ${target ? `insert into practice_targets (user_id, kind, name) values ('${who.id}', ${q(kind)}, ${q(target)}) on conflict do nothing;` : ""}
    ${project ? `insert into projects (user_id, name) values ('${who.id}', ${q(project)}) on conflict do nothing;` : ""}
    insert into activities (id, user_id, turn_id, media_id, kind, title, language, target_id, project_id, excluded, measure)
      values ('${activity}', '${who.id}', '${turn}', '${asset}', ${q(kind)}, 'A title', ${q(language)}, ${targetId ?? "null"}, ${projectId ?? "null"}, ${excluded}, ${measure});
    ${run ? `insert into analysis_runs (user_id, turn_id, media_id, status, artifacts) values ('${who.id}', '${turn}', '${asset}', '${run}', '{"peaks":[0.5]}');` : ""}
    ${Object.entries(measured).map(([metric, value]) => `insert into measurements (user_id, activity_id, media_id, metric, value, unit, start_ms, end_ms, method, method_version, quality, reference_id)
      values ('${who.id}', '${activity}', '${asset}', '${metric}', ${value}, 'x', 0, ${seconds * 1000}, 'm', '1', '${quality}', ${q(reference)});`).join("")}
    commit;`);
  return { turn, media: asset, activity, conversation };
}

const jobs = (media) => Number(sql(`select count(*) from pgmq.q_media where message->>'run' = (select id::text from analysis_runs where media_id='${media}')`));
const status = (media) => sql(`select status from analysis_runs where media_id='${media}'`);
const section = (view, kind) => view.sections.find((item) => item.kind === kind);
const widget = (from, type) => from.widgets.find((item) => item.type === type);
const stat = (from, label) => from.widgets.filter((item) => item.type === "stats").flatMap((item) => item.items).find((item) => item.label === label)?.value;

/** Everything the other person could have touched. */
const everything = (who) => sql(["activities", "analysis_runs", "measurements", "moments", "goals", "practice_targets", "projects", "turns", "media_assets", "insight_snapshots"]
  .map((table) => `select '${table}', coalesce(md5(string_agg(t::text, '|' order by t::text)), '') from ${table} t where user_id='${who.id}';`).join("\n"));

const tests = [];
const test = (name, work) => tests.push([name, work]);
let a, b;
const s = {};

// The worker would take the jobs these tests look for.
if (await fetch("http://127.0.0.1:4020/health").then(() => true, () => false)) throw new Error("Stop the worker (npm run worker) first.");

test("someone new has an empty page for every period, and never the example", async () => {
  for (const period of ["week", "month", "all"]) {
    const { status: code, body } = await a.call(`patterns?period=${period}&zone=UTC`);
    assert.equal(code, 200);
    assert.deepEqual([body.sample, body.empty, body.sections, body.made], [false, true, [], null]);
    assert.equal(body.period, period);
  }
  assert.equal((await a.call("patterns?period=decade")).status, 400);
});

test("numbers are right and only what was done is there", async () => {
  sql(`insert into users (id) values ('${a.id}'), ('${b.id}') on conflict do nothing`);
  const talk = uuid();
  s.talk = seed(a, ago(2), { conversation: talk, seconds: 600, measured: { speaking_pace: 100 }, topics: ["Work"] });
  seed(a, ago(1), { conversation: talk, seconds: 60, measured: { speaking_pace: 200 }, topics: ["work"] });
  s.first = seed(a, ago(3), { kind: "instrument_practice", target: "Clair de Lune", seconds: 120, measured: { tempo: 60 } });
  s.second = seed(a, ago(1), { kind: "instrument_practice", target: "Clair de Lune", seconds: 180, measured: { tempo: 66 } });
  s.bad = seed(a, today, { kind: "instrument_practice", target: "Clair de Lune", seconds: 60, measured: { tempo: 987654321 }, quality: "unreliable" });
  seed(a, today, { kind: "singing", seconds: 500, excluded: true });
  s.paint = seed(a, today, { kind: "creative_project", project: "Harbor", media: "image", seconds: 0, run: null });

  const { body } = await a.call("patterns?period=week&zone=UTC");
  assert.equal(body.sample, false);
  assert.deepEqual(body.sections.map((item) => item.kind).sort(), ["creative_project", "instrument_practice", "personal_conversation"]);
  assert.deepEqual(body.counts, { activeDays: 4, conversations: 5, calls: 0, liveSeconds: 0, texts: 0, audios: 5, audioSeconds: 1020, videos: 0, videoSeconds: 0, photos: 1, practice: 3, practiceSeconds: 360, practiceRough: false, made: 0 });
  assert.equal(body.chart.slots.length, 7);
  assert.equal(stat(section(body, "personal_conversation"), "Speaking pace"), "About 109 words a minute");
  // Two messages of one conversation.
  assert.equal(widget(section(body, "personal_conversation"), "topics"), undefined);
  const music = section(body, "instrument_practice");
  assert.equal(stat(music, "Days practiced"), "3");
  assert.deepEqual(widget(music, "compare").comparison.rows, [{ metric: "tempo", label: "Tempo", unit: "BPM", first: 60, latest: 66, estimated: false }]);
  assert.equal(widget(section(body, "creative_project"), "projects").items[0].name, "Harbor");
  assert.ok(!JSON.stringify(body).includes("987654321"));
  assert.equal(body.lookingBack.join(" "), "Clair de Lune was your main focus this week.");
});

test("another person's page holds only their own, and a busy week is not cut off at 1,000", async () => {
  s.own = seed(b, today, { kind: "cooking" });
  sql(`with made as (insert into conversations (id, user_id) select gen_random_uuid(), '${b.id}' from generate_series(1, 1249) returning id)
    insert into turns (id, conversation_id, user_id, local_day, local_hour, request_text, transcript, reply, delivery) select gen_random_uuid(), id, '${b.id}', '${today}', 1, 'hello', '', '', '' from made`);
  const { body } = await b.call("patterns?period=week&zone=UTC");
  assert.equal(body.counts.conversations, 1250);
  assert.deepEqual(body.sections.map((item) => item.kind), ["cooking"]);
});

test("one activity over all time", async () => {
  s.old = seed(a, ago(500), { kind: "instrument_practice", target: "Clair de Lune", measured: { tempo: 50 } });
  const { body } = await a.call("activities/instrument_practice?zone=UTC");
  assert.equal(body.sessions, 4);
  assert.equal(widget(body, "compare").comparison.rows[0].first, 50);
  assert.equal((await a.call("activities/instrument_practice?zone=UTC&period=week")).body.sessions, 3);
  assert.equal((await b.call("activities/instrument_practice")).status, 404);
  assert.equal((await a.call("activities/mood")).status, 404);
});

test("a recording comes with its evidence, without unreliable numbers", async () => {
  const { body } = await a.call(`recordings/${s.second.turn}`);
  assert.equal(body.analysis, "done");
  assert.deepEqual(body.artifacts, { [s.second.media]: { peaks: [0.5] } });
  assert.equal(body.measurements[0].items[0].label, "Tempo");
  assert.ok(!("referenceId" in body.measurements[0].items[0]));
  assert.deepEqual(body.comparable.map((item) => item.turnId), [s.old.turn, s.first.turn, s.bad.turn]);
  assert.deepEqual((await a.call(`recordings/${s.bad.turn}`)).body.measurements, []);
  assert.equal((await a.call(`recordings/${s.paint.turn}`)).body.analysis, null);
});

test("comparing needs the same thing", async () => {
  const good = await a.call("compare", "POST", { first: s.second.turn, latest: s.first.turn });
  assert.equal(good.status, 200);
  assert.equal(good.body.first.turnId, s.first.turn);
  const not = await a.call("compare", "POST", { first: s.first.turn, latest: s.talk.turn });
  assert.deepEqual([not.status, not.body.error], [422, "not-comparable"]);
  assert.equal((await a.call("compare", "POST", { first: s.first.turn })).status, 400);
});

test("measuring again queues once, even when asked five times at once", async () => {
  const answers = await Promise.all(Array.from({ length: 5 }, () => a.call("analysis", "POST", { turnId: s.first.turn })));
  assert.ok(answers.every((item) => item.body.queued === true));
  assert.equal(status(s.first.media), "queued");
  assert.equal(jobs(s.first.media), 1);
  sql(`update analysis_runs set status='running' where media_id='${s.first.media}'`);
  await a.call("analysis", "POST", { turnId: s.first.turn });
  assert.equal(jobs(s.first.media), 1);
  // A recording saved while insights were off has no run yet.
  const fresh = seed(a, today, { run: null, measure: true });
  await Promise.all([a.call("analysis", "POST", { turnId: fresh.turn }), a.call("analysis", "POST", { turnId: fresh.turn })]);
  assert.equal(jobs(fresh.media), 1);
  assert.equal((await a.call("analysis", "POST", { turnId: s.paint.turn })).body.queued, false);
});

test("correcting an activity", async () => {
  const wrong = seed(a, today, { kind: "singing", target: "Scales" });
  const path = `activities/${wrong.activity}`;
  const fixed = await a.call(path, "PATCH", { kind: "instrument_practice" });
  assert.deepEqual([fixed.body.kind, fixed.body.target], ["instrument_practice", "Scales"]);
  assert.equal(sql(`select corrected from activities where id='${wrong.activity}'`), "t");
  assert.equal(jobs(wrong.media), 1);
  const renamed = await a.call(path, "PATCH", { target: "clair de LUNE", project: "Recital" });
  assert.deepEqual([renamed.body.target, renamed.body.project], ["Clair de Lune", "Recital"]);
  assert.equal(sql(`select count(*) from practice_targets where user_id='${a.id}' and kind='instrument_practice' and lower(name)='clair de lune'`), "1");
  assert.equal((await a.call(path, "PATCH", { target: null })).body.target, null);
  assert.equal((await a.call(path, "PATCH", { excluded: true })).body.excluded, true);
  assert.equal(jobs(wrong.media), 1);
  for (const bad of [{}, { kind: "mood" }, { target: "x".repeat(121) }, { target: "  " }, { user_id: b.id }, null]) assert.equal((await a.call(path, "PATCH", bad)).status, 400);
});

test("choosing the version to match measures the others again", async () => {
  sql(`update analysis_runs set status='done' where user_id='${a.id}'; delete from pgmq.q_media where message->>'run' in (select id::text from analysis_runs where user_id='${a.id}')`);
  assert.deepEqual((await a.call("targets/reference", "PUT", { turnId: s.second.turn })).body, { set: true });
  assert.equal(sql(`select reference_media_id from practice_targets where user_id='${a.id}' and kind='instrument_practice' and name='Clair de Lune'`), s.second.media);
  assert.deepEqual([s.first, s.bad, s.old, s.second, s.talk].map((item) => jobs(item.media)), [1, 1, 1, 0, 0]);
  assert.equal((await a.call("targets/reference", "PUT", { turnId: s.talk.turn })).status, 422);
});

test("moments", async () => {
  const good = { turnId: s.first.turn, mediaId: s.first.media, startMs: 1000, endMs: 5000, note: "Here" };
  const saved = await a.call("moments", "POST", good);
  assert.equal(saved.status, 200);
  s.moment = saved.body;
  assert.deepEqual((await a.call("moments")).body, [s.moment]);
  for (const change of [{ startMs: -1 }, { endMs: 500 }, { startMs: 400_000, endMs: null }, { note: "x".repeat(501) }, { mediaId: "nope" }]) assert.equal((await a.call("moments", "POST", { ...good, ...change })).status, 400, JSON.stringify(change));
  // Both are theirs, but the recording is from another turn.
  assert.equal((await a.call("moments", "POST", { ...good, mediaId: s.second.media })).status, 404);
  assert.equal(widget(section((await a.call("patterns?period=week&zone=UTC")).body, "instrument_practice"), "moments").items[0].id, s.moment.id);
});

test("goals, and suggested ones wait for a yes", async () => {
  s.goal = uuid();
  sql(`insert into goals (id, user_id, content, activity_kind, source_turn_id) values ('${s.goal}', '${a.id}', 'Play it from memory', 'instrument_practice', '${s.first.turn}')`);
  const shown = async () => widget(section((await a.call("patterns?period=week&zone=UTC")).body, "instrument_practice"), "goals")?.items ?? [];
  assert.deepEqual((await shown()).map((goal) => goal.status), ["suggested"]);
  assert.equal((await a.call(`goals/${s.goal}`, "PATCH", { status: "active" })).body.status, "active");
  await a.call(`goals/${s.goal}`, "PATCH", { status: "done" });
  assert.notEqual(sql(`select done_at from goals where id='${s.goal}'`), "");
  assert.equal((await a.call(`goals/${s.goal}`, "PATCH", { status: "suggested" })).status, 400);
  const added = await a.call("goals", "POST", { content: "  Finish the harbor  ", kind: "creative_project" });
  assert.deepEqual([added.body.content, added.body.status], ["Finish the harbor", "active"]);
  assert.equal((await a.call("goals")).body.length, 2);
  assert.equal((await a.call("goals", "POST", { content: "x".repeat(301) })).status, 400);
  assert.equal((await a.call(`goals/${added.body.id}`, "DELETE")).body.deleted, true);
  // Gone, but for a trace that cannot be read.
  const trace = sql(`select array_to_string(words, ' ') from forgotten_notes where user_id='${a.id}'`);
  assert.equal(trace.split(" ").length, 3);
  assert.doesNotMatch(trace, /finish|harbor/i);
});

/** Something said in a live call, the way the server saves it. */
function said(who, conversation, call, { seconds = 0, day = today, transcript = "I want to learn the violin this winter", sensitive = false, crisis = false } = {}) {
  const id = uuid();
  sql(`insert into conversations (id, user_id) values ('${conversation}', '${who.id}') on conflict do nothing;
    insert into calls (id, user_id, conversation_id, local_day, seconds) values ('${call}', '${who.id}', '${conversation}', '${day}', ${seconds}) on conflict do nothing;
    insert into turns (id, conversation_id, user_id, local_day, local_hour, transcript, reply, delivery, sensitive, crisis, call_id) values ('${id}', '${conversation}', '${who.id}', '${day}', 1, ${q(transcript)}, 'a reply', '', ${sensitive}, ${crisis}, '${call}')`);
  return id;
}

test("live calls: each once, with their own time, and gone when they are deleted", async () => {
  const c = await guest();
  s.more = [c];
  sql(`insert into users (id) values ('${c.id}') on conflict do nothing`);
  const [talk, first, second, dark] = [uuid(), uuid(), uuid(), uuid()];
  for (const transcript of ["...mm-hmm", "I want to learn the violin this winter", "Yeah"]) said(c, talk, first, { seconds: 120, transcript });
  said(c, talk, second, { seconds: 45 });
  said(c, uuid(), dark, { seconds: 900, sensitive: true });
  said(c, uuid(), uuid(), { seconds: 900, sensitive: true, crisis: true });
  const page = async () => (await c.call("patterns?period=week&zone=UTC")).body;
  const { counts, sections } = await page();
  assert.deepEqual([counts.conversations, counts.calls, counts.liveSeconds, counts.texts, counts.audios], [1, 2, 165, 0, 0]);
  assert.deepEqual(sections.map((item) => [item.kind, item.sessions]), [["personal_conversation", 1]]);
  const detail = (await c.call("activities/personal_conversation?zone=UTC")).body;
  assert.deepEqual(widget(detail, "sessions").items.map((item) => [item.conversationId, item.title]), [[talk, "I want to learn the violin this winter"]]);
  assert.equal((await c.call("conversations")).body.find((item) => item.id === talk).title, "I want to learn the violin this winter");
  // Memory and measuring are not what counts a conversation.
  sql(`update users set memory_enabled = false, insights_enabled = false where id='${c.id}'`);
  assert.deepEqual((await page()).counts, counts);
  const moved = JSON.parse((await (await fetch(`${APP}/api/me/export`, { headers: { authorization: `Bearer ${c.token}` } })).text()));
  assert.equal(moved.calls.length, 4);
  await c.call(`conversations/${talk}`, "DELETE");
  assert.equal((await page()).empty, true);
  assert.equal(sql(`select count(*) from calls where conversation_id='${talk}'`), "0");
});

test("what was made is counted once, and never from something painful", async () => {
  const d = await guest();
  s.more.push(d);
  sql(`insert into users (id) values ('${d.id}') on conflict do nothing`);
  const make = (who, { sensitive = false, versions = 1, excluded = false } = {}) => {
    const { turn } = seed(who, today, { kind: "learning", excluded });
    sql(`update turns set sensitive=${sensitive} where id='${turn}'`);
    const root = uuid();
    for (let version = 1; version <= versions; version++)
      sql(`insert into creations (id, user_id, turn_id, position, root, version, block, state) values (${version === 1 ? `'${root}'` : "gen_random_uuid()"}, '${who.id}', '${turn}', ${version - 1}, '${root}', ${version}, '{"type":"quiz","title":"Notes","questions":[{"question":"a","choices":["1","2"],"answer":0,"why":""}]}', '{"answers":[0]}')`);
  };
  make(d, { versions: 3 });
  make(d, { sensitive: true });
  make(d, { excluded: true });
  const { body } = await d.call("patterns?period=all&zone=UTC");
  assert.deepEqual([body.counts.made, body.made.items.length, body.made.items[0].status], [1, 1, "1 of 1 right"]);
  assert.equal(section(body, "learning").made.length, 1);
});

test("a made exercise stands with the music, moves when that is corrected, goes when it is deleted, and opening asks no AI", async () => {
  const e = await guest();
  s.more.push(e);
  sql(`insert into users (id) values ('${e.id}') on conflict do nothing`);
  const calls = async () => (await (await fetch(`${process.env.STAND_IN_URL ?? "http://127.0.0.1:4010"}/calls`)).json()).length;
  const page = async () => (await e.call("patterns?period=week&zone=UTC")).body;
  const played = seed(e, today, { kind: "instrument_practice", measured: { activity_seconds: 60 } });
  // Asked for in the same talk, and nobody named what it was about.
  const asked = uuid();
  sql(`insert into turns (id, conversation_id, user_id, created_at, local_day, local_hour, request_text, transcript, reply, delivery) values ('${asked}', '${played.conversation}', '${e.id}', '${today}T00:00:09Z', '${today}', 0, 'an exercise please', '', 'a reply', '');
    insert into activities (user_id, turn_id, kind) values ('${e.id}', '${asked}', 'other');
    insert into creations (user_id, turn_id, position, root, version, block, state) values ('${e.id}', '${asked}', 0, gen_random_uuid(), 1, '{"type":"music","title":"One line","about":"","tempo":80,"beats":4,"key":"C","chords":[],"tracks":[{"name":"Melody","instrument":"piano","hand":null,"notes":[[60,0,1,80]]}],"from_recording":false}', '{}')`);
  const before = await calls();
  const first = await page();
  assert.deepEqual(first.sections.map((item) => [item.kind, item.made.map((made) => made.title)]), [["instrument_practice", ["One line"]]]);
  assert.equal(first.made.items.length, 1);
  await e.call(`activities/${played.activity}`, "PATCH", { kind: "music_creation" });
  assert.deepEqual((await page()).sections.map((item) => [item.kind, item.made.length]), [["music_creation", 1]]);
  await e.call(`turns/${asked}`, "DELETE");
  const without = await page();
  assert.deepEqual([without.made, without.sections.map((item) => item.made.length)], [null, [0]]);
  await e.call(`conversations/${played.conversation}`, "DELETE");
  assert.equal((await page()).empty, true);
  assert.equal(await calls(), before);
});

test("one person can never read or change another's things", async () => {
  const before = everything(a);
  const tries = [
    [`recordings/${s.first.turn}`],
    [`activities/${s.first.activity}`, "PATCH", { excluded: true }],
    [`activities/${s.first.activity}`, "PATCH", { kind: "singing", target: "Mine", project: "Mine" }],
    ["compare", "POST", { first: s.first.turn, latest: s.second.turn }],
    ["compare", "POST", { first: s.own.turn, latest: s.second.turn }],
    ["analysis", "POST", { turnId: s.second.turn }],
    ["targets/reference", "PUT", { turnId: s.first.turn }],
    ["moments", "POST", { turnId: s.first.turn, mediaId: s.first.media, startMs: 0 }],
    ["moments", "POST", { turnId: s.own.turn, mediaId: s.first.media, startMs: 0 }],
    ["moments", "POST", { turnId: s.first.turn, mediaId: s.own.media, startMs: 0 }],
    [`moments/${s.moment.id}`, "DELETE"],
    [`goals/${s.goal}`, "PATCH", { content: "Mine" }],
    [`goals/${s.goal}`, "DELETE"],
  ];
  for (const [path, method, json] of tries) {
    const { status: code, body } = await b.call(path, method, json);
    assert.deepEqual([code, body], [404, { error: "not-found" }], `${method ?? "GET"} ${path} ${JSON.stringify(json)}`);
  }
  // The same name makes their own piece, never a link to someone else's.
  await b.call(`activities/${s.own.activity}`, "PATCH", { kind: "instrument_practice", target: "Clair de Lune", project: "Harbor" });
  assert.equal(sql(`select t.user_id = '${b.id}' and p.user_id = '${b.id}' from activities a join practice_targets t on t.id = a.target_id join projects p on p.id = a.project_id where a.id='${s.own.activity}'`), "t");
  await b.call("targets/reference", "PUT", { turnId: s.own.turn });
  for (const path of ["patterns?period=all", "activities/instrument_practice", `recordings/${s.own.turn}`, "moments", "goals"]) {
    const text = JSON.stringify((await b.call(path)).body);
    for (const id of [s.first.turn, s.second.turn, s.first.media, s.moment.id, s.goal]) assert.ok(!text.includes(id), path);
  }
  assert.equal(everything(a), before);
  for (const [path, method, json] of [...tries, ["patterns"], ["moments"], ["goals"], ["activities/singing"]]) {
    const answer = await fetch(`${APP}/api/${path}`, { method, body: json && JSON.stringify(json) });
    assert.equal(answer.status, 401, path);
  }
});

test("with insights off nothing measured is shown or queued", async () => {
  sql(`update users set insights_enabled=false where id='${a.id}'`);
  const { body } = await a.call("patterns?period=week&zone=UTC");
  assert.equal(stat(section(body, "personal_conversation"), "Speaking pace"), undefined);
  // What they did still counts. Only the numbers about their recordings are gone.
  assert.ok(body.counts.practice > 0 && section(body, "instrument_practice") && body.sections.every((item) => !widget(item, "trend") && !widget(item, "compare")));
  assert.equal((await a.call(`recordings/${s.second.turn}`)).body.analysis, null);
  assert.equal((await a.call("analysis", "POST", { turnId: s.second.turn })).body.queued, false);
});

let failed = 0;
try {
  a = await guest();
  b = await guest();
  for (const [name, work] of tests) {
    try { await work(); console.log(`ok    ${name}`); } catch (error) { failed++; console.log(`FAIL  ${name}\n${error.stack}`); }
  }
} finally {
  for (const who of [a, b, ...(s.more ?? [])].filter(Boolean)) {
    sql(`delete from pgmq.q_media where message->>'run' in (select id::text from analysis_runs where user_id='${who.id}'); delete from auth.users where id='${who.id}'`);
    assert.equal(sql(`select count(*) from turns where user_id='${who.id}'`), "0");
  }
}
console.log(failed ? `${failed} failed` : `all ${tests.length} passed`);
process.exitCode = failed ? 1 : 0;
