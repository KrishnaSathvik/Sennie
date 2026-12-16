// The whole worker against the local Supabase. Makes a throwaway person and deletes them.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { after, before, beforeEach, test } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import type { ActivityKind } from "../../src/lib/activities.ts";
import { VERSION } from "../../worker/analyze.ts";
import { ffmpeg, joined, noise, place, pluck, silence, tone, wav } from "./sounds.ts";

assert.match(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "", /^http:\/\/(127\.0\.0\.1|localhost):/, "only ever run this against a local database");

// Watches what the worker asks Supabase for, so a change can land at an exact moment.
const real = globalThis.fetch;
let downloads = 0;
let afterSaving: (() => Promise<unknown>) | null = null;
let onDownload: (() => Promise<unknown>) | null = null;
globalThis.fetch = async (input, init) => {
  const url = String(input instanceof Request ? input.url : input);
  const method = init?.method ?? "GET";
  const response = await real(input, init);
  if (method === "GET" && url.includes("/storage/v1/object/")) {
    downloads++;
    const then = onDownload;
    onDownload = null;
    await then?.();
  }
  if (method === "POST" && url.includes("/rest/v1/measurements")) {
    const then = afterSaving;
    afterSaving = null;
    await then?.();
  }
  return response;
};

const { db, must } = await import("../../worker/store.ts");
const { step } = await import("../../worker/queue.ts");
const { isPlainPath, serve } = await import("../../worker/server.ts");

const SCALE = [60, 62, 64, 65, 67, 69, 71, 72];
const tune = (notes: number[], gap = 0.5) => wav(place(notes.length * gap + 1, notes.map((midi, i) => ({ at: 0.2 + i * gap, sound: pluck(midi, gap * 0.9) }))));
const song = wav(joined(...SCALE.flatMap((midi) => [tone(midi, 0.7), silence(0.05)])));
const piano = tune([...SCALE, ...SCALE]);

let user = "";
const paths: string[] = [];
const leftovers = () => readdirSync(tmpdir()).filter((name) => name.startsWith("lilt-worker-"));

before(async () => {
  const waiting = must(await db.from("analysis_runs").select("id").in("status", ["queued", "running"]));
  assert.equal(waiting!.length, 0, "someone else's recordings are waiting to be measured, so this would get in their way");
  const { data, error } = await db.auth.admin.createUser({ email: `worker-${crypto.randomUUID()}@example.com`, email_confirm: true });
  assert.ifError(error);
  user = data.user!.id;
  must(await db.from("users").insert({ id: user }));
});
after(async () => {
  if (paths.length) await db.storage.from("clips").remove(paths);
  if (user) assert.ifError((await db.auth.admin.deleteUser(user)).error);
  assert.deepEqual(leftovers(), []);
});
beforeEach(async () => {
  downloads = 0;
  await drain();
});

async function drain() {
  while (await step(1));
}

type Part = { kind: ActivityKind; measure?: boolean; target?: string; start?: number; end?: number; language?: string };

/** One saved turn with one recording, made the way the app makes it, which also queues it. */
async function record(file: string, parts: Part[], { transcript = "", video = false, peaks = [] as number[] } = {}) {
  const [turn, media] = [crypto.randomUUID(), crypto.randomUUID()];
  const [ending, type] = video ? ["mp4", "video/mp4"] : ["wav", "audio/wav"];
  const path = `${user}/${media}.${ending}`;
  paths.push(path);
  must(await db.storage.from("clips").upload(path, readFileSync(file), { contentType: type }));
  must(await db.from("media_assets").insert({ id: media, user_id: user, kind: video ? "video" : "audio", path, type, seconds: 6, peaks, status: "ready" }));
  must(await db.from("turn_claims").insert({ turn_id: turn, user_id: user, day: "2026-01-01", network: "test" }));
  const saved = must(
    await db.rpc("save_turn", {
      p: {
        turn: { id: turn, conversation_id: crypto.randomUUID(), user_id: user, local_day: "2026-01-01", local_hour: 9, seconds: 6, request_text: "", transcript, reply: "ok", delivery: "even", crisis: false },
        media: [media],
        activities: parts.map(({ kind, target, start, end, language, measure = true }) => ({ media_id: media, kind, measure, title: "t", language: language ?? null, start_ms: start ?? null, end_ms: end ?? null, project: null, target: target ?? null })),
        observations: [], topics: [], memories: [], goals: [], research: [],
      },
    }),
  );
  assert.equal(saved, true);
  return { turn, media, path };
}

const runOf = async (media: string) => must(await db.from("analysis_runs").select("*").eq("media_id", media).maybeSingle());
const numbers = async (media: string) => must(await db.from("measurements").select("*").eq("media_id", media).order("metric"))!;
const valueOf = async (media: string, metric: string) => (await numbers(media)).find((row) => row.metric === metric);
const again = async (media: string) => {
  const id = (await runOf(media))!.id;
  must(await db.from("analysis_runs").update({ status: "queued" }).eq("id", id));
  must(await db.rpc("queue_run", { p_run: id }));
};
const isEmpty = async () => assert.equal(await step(1), false, "the queue should be empty");

test("measures a recording, and doing it twice changes nothing", async () => {
  const { media } = await record(song, [{ kind: "singing" }]);
  assert.equal(await step(), true);
  await isEmpty();
  const run = (await runOf(media))!;
  assert.deepEqual([run.status, run.attempts, run.version, run.problem], ["done", 1, VERSION, null]);
  assert.equal(run.artifacts.notes.length, 8);
  assert.equal(run.artifacts.peaks.length, 60);
  const { peaks } = must(await db.from("media_assets").select("peaks").eq("id", media).single())!;
  assert.deepEqual(peaks, run.artifacts.peaks);
  const strip = (rows: Record<string, unknown>[]) => rows.map(({ metric, value, quality, reference_id }) => ({ metric, value, quality, reference_id }));
  const first = strip(await numbers(media));
  assert.equal(first.find((row) => row.metric === "highest_note")!.value, 72);
  await again(media);
  await drain();
  assert.deepEqual(strip(await numbers(media)), first);
});

test("leaves alone what nobody wanted numbers about, even when a job asks", async () => {
  const mixed = await record(song, [{ kind: "singing", start: 0, end: 3000 }, { kind: "personal_conversation", start: 3000, end: 6000, measure: false }]);
  await drain();
  const parts = must(await db.from("activities").select("id, kind").eq("media_id", mixed.media))!;
  const talk = parts.find((part) => part.kind === "personal_conversation")!.id;
  assert.ok((await numbers(mixed.media)).length > 0);
  assert.equal((await numbers(mixed.media)).filter((row) => row.activity_id === talk).length, 0);
  assert.equal((await runOf(mixed.media))!.artifacts.speech, undefined);

  // Marked afterwards, as if something had gone round the app.
  const later = await record(song, [{ kind: "singing" }]);
  must(await db.from("turns").update({ sensitive: true }).eq("id", later.turn));
  downloads = 0;
  await drain();
  assert.deepEqual([(await runOf(later.media))!.problem, downloads, (await numbers(later.media)).length], ["not-wanted", 0, 0]);
});

test("keeps peaks it was given, and drops numbers that no longer apply", async () => {
  const { media } = await record(song, [{ kind: "singing" }], { peaks: [0.5, 1] });
  await step();
  assert.deepEqual(must(await db.from("media_assets").select("peaks").eq("id", media).single())!.peaks, [0.5, 1]);
  must(await db.from("activities").update({ kind: "cooking" }).eq("media_id", media));
  await again(media);
  await step();
  assert.deepEqual((await numbers(media)).map((row) => row.metric), ["activity_seconds"]);
});

test("a turn deleted before its job runs, and one deleted halfway", async () => {
  const early = await record(song, [{ kind: "singing" }]);
  must(await db.from("turns").delete().eq("id", early.turn));
  assert.equal(await step(), true);
  assert.equal(downloads, 0);
  const late = await record(song, [{ kind: "singing" }]);
  onDownload = async () => must(await db.from("turns").delete().eq("id", late.turn));
  assert.equal(await step(), true);
  assert.equal(downloads, 1);
  await isEmpty();
  for (const { media } of [early, late]) {
    assert.equal(await runOf(media), null);
    assert.deepEqual(await numbers(media), []);
  }
});

test("insights switched off before and during", async () => {
  const setting = async (on: boolean) => must(await db.from("users").update({ insights_enabled: on }).eq("id", user));
  const before = await record(song, [{ kind: "singing" }]);
  await setting(false);
  await step();
  assert.equal(downloads, 0);
  await setting(true);
  const during = await record(song, [{ kind: "singing" }]);
  onDownload = () => setting(false);
  await step();
  await setting(true);
  await isEmpty();
  for (const { media } of [before, during]) {
    assert.deepEqual(await numbers(media), []);
    assert.deepEqual([(await runOf(media))!.status, (await runOf(media))!.artifacts], ["failed", {}]);
  }
});

test("a bad file fails at once and the next one still works", async () => {
  const bad = await record(wav(new Float32Array(0)), [{ kind: "singing" }]);
  const good = await record(song, [{ kind: "singing" }]);
  await drain();
  const run = (await runOf(bad.media))!;
  assert.deepEqual([run.status, run.attempts, run.problem], ["failed", 1, "unreadable"]);
  assert.equal((await runOf(good.media))!.status, "done");
});

test("a passing problem is tried three times, then given up", async () => {
  const { media, path } = await record(song, [{ kind: "singing" }]);
  must(await db.storage.from("clips").remove([path]));
  for (let read = 1; read <= 3; read++) {
    assert.equal(await step(1), true);
    const run = (await runOf(media))!;
    assert.deepEqual([run.attempts, run.status], [read, read < 3 ? "running" : "failed"]);
    await wait(1200);
  }
  await isEmpty();
  assert.deepEqual(await numbers(media), []);
});

test("videos with sound and without", async () => {
  const picture = ["-f", "lavfi", "-i", "color=c=black:s=64x64:r=10:d=6"];
  const loud = await record(ffmpeg("mp4", ...picture, "-i", song, "-c:a", "aac", "-shortest"), [{ kind: "singing" }], { video: true });
  const mute = await record(ffmpeg("mp4", ...picture), [{ kind: "physical_activity" }], { video: true });
  await drain();
  assert.equal((await valueOf(loud.media, "note_count"))!.value, 8);
  assert.deepEqual((await numbers(mute.media)).map((row) => [row.metric, row.value]), [["activity_seconds", 6]]);
});

const point = async (target: string, media: string) =>
  must(await db.from("practice_targets").update({ reference_media_id: media }).eq("user_id", user).eq("name", target));

test("reference numbers carry the reference recording's media id, and follow a change of reference", async () => {
  const part: Part = { kind: "instrument_practice", target: "Scale" };
  const right = await record(piano, [part]);
  const other = await record(tune([...SCALE, ...SCALE].map((midi, i) => (i % 4 === 3 ? midi + 1 : midi))), [part]);
  const mine = await record(piano, [part]);
  await drain();
  assert.equal(await valueOf(mine.media, "note_accuracy"), undefined);

  await point("Scale", right.media);
  await again(mine.media);
  await step();
  const matched = (await numbers(mine.media)).filter((row) => row.reference_id !== null);
  assert.deepEqual(matched.map((row) => [row.metric, row.reference_id]), [["note_accuracy", right.media], ["timing_deviation", right.media]]);
  assert.equal(matched[0].value, 100);

  // Another reference is chosen while it runs. No second job is queued for that.
  await again(mine.media);
  downloads = 0;
  onDownload = () => point("Scale", other.media);
  await step();
  await isEmpty();
  assert.equal(downloads, 2);
  const now = (await valueOf(mine.media, "note_accuracy"))!;
  assert.deepEqual([now.value, now.reference_id], [75, other.media]);

  // A recording is never compared with itself.
  await again(other.media);
  await step();
  assert.equal(await valueOf(other.media, "note_accuracy"), undefined);
});

test("an activity corrected while it runs is measured again, whenever the correction lands", async () => {
  const correct = (media: string, values: object) => async () => must(await db.from("activities").update(values).eq("media_id", media));
  const during = await record(song, [{ kind: "singing" }]);
  onDownload = correct(during.media, { kind: "cooking" });
  await step();
  assert.equal(downloads, 2);
  const saving = await record(song, [{ kind: "singing" }]);
  downloads = 0;
  afterSaving = correct(saving.media, { start_ms: 0, end_ms: 2200 });
  await step();
  await isEmpty();
  assert.equal(downloads, 2);
  assert.deepEqual((await numbers(during.media)).map((row) => row.metric), ["activity_seconds"]);
  assert.deepEqual([(await valueOf(saving.media, "activity_seconds"))!.value, (await valueOf(saving.media, "highest_note"))!.value], [2.2, 64]);
  for (const { media } of [during, saving]) assert.equal((await runOf(media))!.status, "done");
});

test("asking for a number out loud", async () => {
  const { path, media } = await record(song, [{ kind: "singing" }]);
  await drain();
  const broken = await record(wav(new Float32Array(0)), []);
  await drain();
  const server = await serve("right", 0, "127.0.0.1");
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const ask = (body: unknown, secret = "right") => real(`${url}/measure`, { method: "POST", headers: { authorization: `Bearer ${secret}` }, body: typeof body === "string" ? body : JSON.stringify(body) });
  const good = { path, type: "audio/wav", kind: "audio", transcript: "", segments: [{ kind: "singing", startMs: 0, endMs: 6000 }] };
  try {
    assert.deepEqual([(await real(`${url}/health`)).status, (await real(`${url}/other`)).status], [200, 404]);
    const answer = await ask(good);
    const { measurements } = await answer.json();
    assert.equal(answer.status, 200);
    assert.equal(measurements.find((item: { metric: string }) => item.metric === "highest_note").value, 72);
    assert.deepEqual(Object.keys(measurements[0]).sort(), ["endMs", "label", "method", "metric", "quality", "segment", "startMs", "unit", "value"]);
    for (const secret of ["wrong", "", "right "]) assert.equal((await ask(good, secret)).status, secret === "right " ? 200 : 401);
    for (const bad of ["{", "null", { ...good, segments: [{ kind: "nope", startMs: 0, endMs: 1 }] }, { ...good, kind: "image" }, "x".repeat(300_000)]) assert.equal((await ask(bad)).status, 400);
    assert.equal((await ask({ ...good, path: broken.path })).status, 422);
    assert.equal((await ask({ ...good, path: `${user}/missing.wav` })).status, 500);
    for (const bad of ["../x", "/x", "a//b", "a/../b.wav", "a/./b", "http://a/b", "a/b.wav?x=1", "a/%2e%2e/b", "a\\b", "a/b.wav\n", "", 5]) {
      assert.equal(isPlainPath(bad), false, String(bad));
      assert.equal((await ask({ ...good, path: bad })).status, 400);
    }
    assert.ok((await numbers(media)).length > 0);
  } finally {
    server.close();
  }
});

test("holding a try against the notes it was meant to have", async () => {
  const played = [60, 64, 67, 72, 67, 64, 60, 62];
  const { path } = await record(wav(place(5, played.map((midi, index) => ({ at: 0.3 + index * 0.5, sound: pluck(midi, 0.5) })))), []);
  const server = await serve("right", 0, "127.0.0.1");
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/notes`;
  const reference = (notes: number[]) => notes.map((midi, index) => ({ midi, startMs: index * 500, endMs: index * 500 + 500 }));
  const ask = (body: unknown, secret = "right") => real(url, { method: "POST", headers: { authorization: `Bearer ${secret}` }, body: JSON.stringify(body) });
  const good = { path, kind: "audio", sung: false, reference: reference(played) };
  const matched = async (body: unknown) => (await (await ask(body)).json()).match;
  try {
    const right = await matched(good);
    assert.ok(right.madeOut >= right.written * 0.85 && right.different.length === 0, JSON.stringify(right));
    // An octave away is still the same tune.
    assert.ok((await matched({ ...good, reference: reference(played.map((midi) => midi - 12)) })).madeOut >= right.written * 0.85);
    const other = await matched({ ...good, reference: reference(played.map((midi, index) => (index === 5 ? midi + 1 : midi))) });
    assert.deepEqual(other.different.map((item: { midi: number; heard: number }) => [item.midi, item.heard]), [[played[5] + 1, played[5]]]);
    assert.equal((await ask(good, "wrong")).status, 401);
    for (const bad of [{ ...good, path: "../x" }, { ...good, sung: "no" }, { ...good, reference: [{ midi: -1, startMs: 0, endMs: 1 }] }, { ...good, reference: [null] }, { ...good, reference: Array(1001).fill(good.reference[0]) }]) assert.equal((await ask(bad)).status, 400);
  } finally {
    server.close();
  }
});

test("starts, answers, works through the queue, stops when told, and logs nothing private", async () => {
  const free = createServer().listen(0, "127.0.0.1");
  await new Promise((resolve) => free.once("listening", resolve));
  const port = (free.address() as { port: number }).port;
  await new Promise((resolve) => free.close(resolve));
  const { media, turn } = await record(wav(joined(noise(1, 0.1), silence(4))), [{ kind: "speaking_practice" }], { transcript: "xylophone secret" });
  const child = spawn(process.execPath, ["worker/main.ts"], { env: { ...process.env, WORKER_SECRET: "s3cret-value", WORKER_PORT: String(port), WORKER_HOST: "127.0.0.1" } });
  let log = "";
  child.stdout.on("data", (chunk) => (log += chunk));
  child.stderr.on("data", (chunk) => (log += chunk));
  const ended = new Promise((resolve) => child.once("exit", (code, signal) => resolve([code, signal])));
  try {
    for (let i = 0; i < 100 && (await runOf(media))!.status !== "done"; i++) await wait(100);
    assert.equal((await runOf(media))!.status, "done");
    assert.equal((await real(`http://127.0.0.1:${port}/health`)).status, 200);
  } finally {
    child.kill("SIGTERM");
  }
  assert.deepEqual(await ended, [0, null]);
  for (const secret of ["xylophone", "s3cret-value", user, turn, process.env.SUPABASE_SECRET_KEY!]) assert.ok(!log.includes(secret));
});

test("a recording that takes the whole worker down is given up on, and does not hold up the others", async () => {
  const bad = await record(song, [{ kind: "singing" }]);
  const good = await record(song, [{ kind: "singing" }]);
  // Dying leaves no error behind: the job is only read, again and again. Both jobs are read here, so both count.
  for (let reads = 0; reads < 3; reads++) {
    assert.equal(must(await db.rpc("read_jobs", { p_hide: 0, p_count: 1 }))!.length, 1);
  }
  assert.equal(await step(), true);
  const run = (await runOf(bad.media))!;
  assert.deepEqual([run.status, run.problem, downloads], ["failed", "gave-up", 0], "it was opened a fourth time");
  assert.equal(await step(), true);
  assert.equal((await runOf(good.media))!.status, "done");
  await isEmpty();
});

test("says how long a recording really is, also when the file does not say", async () => {
  const folder = mkdtempSync(join(tmpdir(), "lilt-length-"));
  const server = await serve("secret", 0, "127.0.0.1");
  try {
    const ask = (body: object, secret = "secret") =>
      fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/length`, { method: "POST", headers: { authorization: `Bearer ${secret}` }, body: JSON.stringify(body) });
    const put = async (file: string, type: string) => {
      const path = `${user}/${crypto.randomUUID()}.webm`;
      paths.push(path);
      must(await db.storage.from("clips").upload(path, readFileSync(file), { contentType: type }));
      return path;
    };
    const whole = ffmpeg("webm", "-f", "lavfi", "-i", "sine=d=7", "-c:a", "libopus");
    // The way browsers record: written as it goes, so nothing in it says how long it became.
    const live = join(folder, "live.webm");
    writeFileSync(live, execFileSync("ffmpeg", ["-v", "error", "-i", whole, "-c", "copy", "-f", "webm", "-"]));
    for (const file of [whole, live]) {
      const response = await ask({ path: await put(file, "audio/webm") });
      assert.equal(response.status, 200);
      const { seconds } = (await response.json()) as { seconds: number };
      assert.ok(Math.abs(seconds - 7) < 0.1, `${file}: ${seconds}`);
    }
    const text = join(folder, "not-sound");
    writeFileSync(text, "hello");
    assert.equal((await ask({ path: await put(text, "audio/webm") })).status, 422);
    assert.equal((await ask({ path: "../x" })).status, 400);
    assert.equal((await ask({ path: "a/b.webm" }, "wrong")).status, 401);
  } finally {
    server.close();
    rmSync(folder, { recursive: true, force: true });
  }
});

const jobsReady = async () => must(await db.rpc("jobs_ready")) as number;
type Waiting = { msg_id: number; read_ct: number; vt: string };
/** The queue itself is not reachable from outside the database, so this looks in from the inside. */
const jobsFor = async () => JSON.parse(execFileSync("docker", ["exec", "supabase_db_lilt", "psql", "-U", "postgres", "-Atc", "select coalesce(json_agg(q), '[]') from pgmq.q_media q"], { encoding: "utf8" })) as Waiting[];

test("a long job stays with its worker, and nobody else begins it", async () => {
  const { media } = await record(song, [{ kind: "singing" }]);
  onDownload = async () => {
    // Three times as long as the job is hidden for.
    for (let i = 0; i < 12; i++) {
      await wait(250);
      assert.equal(must(await db.rpc("read_jobs", { p_hide: 1, p_count: 1 }))!.length, 0, "another worker got it as well");
    }
  };
  await step(1);
  assert.deepEqual([(await runOf(media))!.status, (await runOf(media))!.attempts, downloads], ["done", 1, 1]);
  await isEmpty();
});

test("a worker that lost its job to another writes nothing", async () => {
  const { media } = await record(song, [{ kind: "singing" }]);
  onDownload = async () => {
    const [{ msg_id, read_ct }] = await jobsFor();
    must(await db.rpc("hold_job", { p_id: msg_id, p_read: read_ct, p_seconds: 0 }));
    assert.equal(must(await db.rpc("read_jobs", { p_hide: 60, p_count: 1 }))!.length, 1);
  };
  await step();
  assert.deepEqual([(await runOf(media))!.status, await numbers(media)], ["running", []]);
  const [{ msg_id, read_ct }] = await jobsFor();
  assert.equal(read_ct, 2, "the other worker's job was touched");
  assert.equal(must(await db.rpc("finish_job", { p_id: msg_id, p_read: 1 })), false);
  must(await db.rpc("hold_job", { p_id: msg_id, p_read: 2, p_seconds: 0 }));
  await step();
  assert.deepEqual([(await runOf(media))!.status, (await runOf(media))!.attempts], ["done", 3]);
});

test("stopped between writing the result and finishing the job: not measured again", async () => {
  const { media } = await record(song, [{ kind: "singing" }]);
  must(await db.from("analysis_runs").update({ status: "done" }).eq("media_id", media));
  assert.equal(await step(), true);
  assert.equal(downloads, 0);
  await isEmpty();
});

test("a run whose job is gone is put back once, and asking twice queues it once", async () => {
  const { media } = await record(song, [{ kind: "singing" }]);
  const { id } = (await runOf(media))!;
  assert.equal(must(await db.rpc("recover_runs")), 0, "its job is still there");
  must(await db.rpc("queue_run", { p_run: id }));
  const jobs = await jobsFor();
  assert.equal(jobs.length, 1);
  must(await db.rpc("finish_job", { p_id: jobs[0].msg_id }));
  assert.equal(await jobsReady(), 0);
  const both = await Promise.all([db.rpc("recover_runs"), db.rpc("recover_runs")]);
  assert.equal(both.reduce((sum, { data }) => sum + data, 0), 1);
  assert.equal(await jobsReady(), 1);
  await step();
  assert.equal((await runOf(media))!.status, "done");
  assert.equal(must(await db.rpc("recover_runs")), 0);
});

test("a second try comes after seconds, not the next day", async () => {
  const { media, path } = await record(song, [{ kind: "singing" }]);
  must(await db.storage.from("clips").remove([path]));
  for (const seconds of [20, 90]) {
    assert.equal(await step(), true);
    const [job] = await jobsFor();
    assert.ok(Math.abs((Date.parse(job.vt) - Date.now()) / 1000 - seconds) < 3, job.vt);
    assert.equal(await jobsReady(), 0);
    must(await db.rpc("hold_job", { p_id: job.msg_id, p_read: job.read_ct, p_seconds: 0 }));
  }
  must(await db.storage.from("clips").upload(path, readFileSync(song), { contentType: "audio/wav" }));
  await step();
  assert.deepEqual([(await runOf(media))!.status, (await runOf(media))!.attempts], ["done", 3]);
});

test("on demand: sleeps until it is asked, needs the secret, and does each job once when asked twice", async () => {
  const port = 4900 + Math.floor(Math.random() * 90);
  const made = [await record(song, [{ kind: "singing" }]), await record(song, [{ kind: "singing" }]), await record(song, [{ kind: "singing" }])];
  const child = spawn(process.execPath, ["worker/main.ts", "--on-demand"], { env: { ...process.env, WORKER_SECRET: "s3cret-value", PORT: String(port), WORKER_HOST: "127.0.0.1" }, stdio: "ignore" });
  const ended = new Promise((resolve) => child.once("exit", (code, signal) => resolve([code, signal])));
  const work = (secret = "s3cret-value") => real(`http://127.0.0.1:${port}/work`, { method: "POST", headers: { authorization: `Bearer ${secret}` } });
  try {
    for (let i = 0; i < 100 && !(await real(`http://127.0.0.1:${port}/health`).catch(() => null)); i++) await wait(100);
    await wait(3000);
    assert.equal(await jobsReady(), 3, "it looked at the queue by itself");
    assert.equal((await work("wrong")).status, 401);
    assert.equal(await jobsReady(), 3);
    const answers = await Promise.all([work(), work()].map(async (response) => ((await (await response).json()) as { jobs: number }).jobs));
    assert.equal(answers[0] + answers[1], 3);
    for (const { media } of made) assert.deepEqual([(await runOf(media))!.status, (await runOf(media))!.attempts], ["done", 1]);
  } finally {
    child.kill("SIGTERM");
  }
  assert.deepEqual(await ended, [0, null]);
});
