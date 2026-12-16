import { isDeepStrictEqual } from "node:util";
import type { ActivityKind } from "../src/lib/activities.ts";
import type { Artifacts } from "../src/lib/types.ts";
import { analyze, VERSION, type Analysis } from "./analyze.ts";
import { Unmeasurable } from "./audio.ts";
import { db, must, withRecording } from "./store.ts";

/** If the worker dies, its job comes back after this. While it works, it keeps saying that the job is still its own. */
const HIDE_SECONDS = 120;
const MOST_READS = 3;
/** How long to wait before the second try and before the third. */
const RETRY_SECONDS = [20, 90];
/** In one request, no job is begun after this. The longest one still has to fit before the request is cut off, at 300 seconds. */
const BEGIN_MS = 120_000;

/** Another worker has this job now, so this one must not write anything any more. */
class Taken extends Error {}

type Job = { msg_id: number; read_ct: number; message: { run?: string } };

type Run = {
  id: string;
  status: "queued" | "running" | "done" | "failed";
  user_id: string;
  media_id: string;
  users: { insights_enabled: boolean };
  media_assets: { path: string; seconds: number };
  turns: { transcript: string; crisis: boolean; sensitive: boolean; media_assets: { kind: string }[] };
};

type Activity = {
  id: string;
  kind: ActivityKind;
  measure: boolean;
  language: string | null;
  start_ms: number | null;
  end_ms: number | null;
  target_id: string | null;
  practice_targets: { reference_media_id: string | null } | null;
};

/** null when the turn was deleted. */
async function readRun(id: string): Promise<Run | null> {
  const fields = `id, status, user_id, media_id, users!inner(insights_enabled), media_assets!inner(path, seconds),
    turns!inner(transcript, crisis, sensitive, media_assets!media_assets_turn_id_fkey(kind))`;
  return must(await db.from("analysis_runs").select(fields).eq("id", id).maybeSingle()) as unknown as Run | null;
}

async function readActivities(mediaId: string): Promise<Activity[]> {
  const fields = "id, kind, measure, language, start_ms, end_ms, target_id, practice_targets(reference_media_id)";
  return must(await db.from("activities").select(fields).eq("media_id", mediaId).order("created_at").order("id")) as unknown as Activity[];
}

/** Notes of the recording they chose as the version to match, if it was measured well enough to match against. */
async function readReference(activity: Activity, run: Run): Promise<Artifacts["notes"] | null> {
  const mediaId = activity.practice_targets?.reference_media_id;
  if (!mediaId || mediaId === run.media_id) return null;
  const [found, source] = await Promise.all([
    db.from("analysis_runs").select("artifacts").eq("media_id", mediaId).eq("user_id", run.user_id).eq("status", "done").maybeSingle(),
    db.from("activities").select("start_ms, end_ms, measurements(metric, quality)").eq("media_id", mediaId).eq("target_id", activity.target_id).eq("user_id", run.user_id).limit(1).maybeSingle(),
  ]);
  const notes = (must(found)?.artifacts as Artifacts | undefined)?.notes;
  const part = must(source);
  if (!notes || !part || !part.measurements.some(({ metric, quality }) => metric === "note_count" && quality !== "unreliable")) return null;
  return notes.filter((note) => note.startMs >= (part.start_ms ?? 0) && note.startMs < (part.end_ms ?? Infinity));
}

async function measure(run: Run, activities: Activity[]): Promise<Analysis> {
  const references = await Promise.all(activities.map((activity) => readReference(activity, run)));
  // With two recordings in one turn, nothing says which words belong to which.
  const alone = run.turns.media_assets.filter(({ kind }) => kind !== "image").length === 1;
  const segments = activities.map((activity, index) => ({
    kind: activity.kind,
    measure: activity.measure,
    startMs: activity.start_ms,
    endMs: activity.end_ms,
    language: activity.language,
    reference: references[index],
  }));
  return withRecording(run.media_assets.path, (file) => analyze(file, segments, alone ? run.turns.transcript : null, run.media_assets.seconds || null));
}

async function save(run: Run, activities: Activity[], { artifacts, measurements }: Analysis): Promise<void> {
  for (const [index, activity] of activities.entries()) {
    const rows = measurements[index].map((item) => ({
      user_id: run.user_id,
      activity_id: activity.id,
      media_id: run.media_id,
      metric: item.metric,
      value: item.value,
      unit: item.unit,
      start_ms: item.startMs,
      end_ms: item.endMs,
      method: item.method,
      method_version: VERSION,
      quality: item.quality,
      reference_id: item.metric === "note_accuracy" || item.metric === "timing_deviation" ? activity.practice_targets!.reference_media_id : null,
    }));
    if (rows.length > 0) must(await db.from("measurements").upsert(rows, { onConflict: "activity_id,metric" }));
    // Whatever was measured last time and not this time is out of date.
    must(await db.from("measurements").delete().eq("activity_id", activity.id).not("metric", "in", `(${rows.map((row) => row.metric).join(",")})`));
  }
  if (artifacts.peaks) must(await db.from("media_assets").update({ peaks: artifacts.peaks }).eq("id", run.media_id).eq("peaks", "{}"));
  await mark(run.id, { status: "done", version: VERSION, problem: null, artifacts, finished_at: new Date().toISOString() });
}

const mark = async (id: string, values: object) => must(await db.from("analysis_runs").update(values).eq("id", id));

/** Measures one run, and again if someone corrects it meanwhile: that does not queue another job. */
async function work(id: string, reads: number, still: () => Promise<void>): Promise<void> {
  for (let first = true; ; first = false) {
    const run = await readRun(id);
    if (!run) return;
    // The worker stopped between writing down the result and finishing the job. Whoever asks for it again sets it to queued.
    if (first && (run.status === "done" || run.status === "failed")) return;
    // Not left waiting, or it could never be asked for again once insights are back on.
    if (!run.users.insights_enabled) return void (await mark(id, { status: "failed", problem: "insights-off" }));
    await mark(id, { status: "running", attempts: reads });
    const activities = await readActivities(run.media_id);
    // The app never asks for these. This holds even if something else does, and before the recording is opened.
    if (run.turns.crisis || run.turns.sensitive || !activities.some((activity) => activity.measure)) return void (await mark(id, { status: "failed", problem: "not-wanted", artifacts: {} }));
    const changed = async () => !isDeepStrictEqual(await readActivities(run.media_id), activities);
    const result = await measure(run, activities);
    if (await changed()) continue;
    const now = await readRun(id);
    if (!now?.users.insights_enabled) continue;
    await still();
    await save(run, activities, result);
    // A correction during the save came too late for the check above and too early to queue a new job.
    if (!(await changed())) return;
  }
}

/** Reads and finishes at most one job. False when there was nothing to do. */
export async function step(hideSeconds = HIDE_SECONDS): Promise<boolean> {
  const [job] = must(await db.rpc("read_jobs", { p_hide: hideSeconds, p_count: 1 })) as Job[];
  if (!job) return false;
  const id = job.message.run;
  const mine = { p_id: job.msg_id, p_read: job.read_ct };
  const still = async () => {
    if (!must(await db.rpc("hold_job", { ...mine, p_seconds: hideSeconds }))) throw new Taken("another worker has it now");
  };
  const started = performance.now();
  let outcome = "finished";
  // Every try was read and none came to an end, not even a bad one: this recording takes the whole worker down with it.
  if (job.read_ct > MOST_READS) {
    if (id) await mark(id, { status: "failed", problem: "gave-up", finished_at: new Date().toISOString() });
    must(await db.rpc("finish_job", mine));
    console.error("job", job.msg_id, `given up on after ${MOST_READS} tries that never ended`);
    return true;
  }
  // One that does not arrive is no harm: there is time for the next.
  const holding = setInterval(() => void still().catch(() => {}), (hideSeconds * 1000) / 4);
  try {
    if (id) await work(id, job.read_ct, still);
  } catch (error) {
    const hopeless = error instanceof Unmeasurable;
    outcome = hopeless ? "cannot be measured" : `failed on read ${job.read_ct}`;
    console.error("job", job.msg_id, error instanceof Error ? error.message : "unknown error");
    if (error instanceof Taken) return true;
    // Left in the queue, it comes back by itself. Nothing else may touch it until then.
    clearInterval(holding);
    if (!hopeless && job.read_ct < MOST_READS) {
      must(await db.rpc("hold_job", { ...mine, p_seconds: Math.min(hideSeconds, RETRY_SECONDS[job.read_ct - 1]) }));
      return true;
    }
    await still();
    if (id) await mark(id, { status: "failed", problem: hopeless ? error.message : "failed", finished_at: new Date().toISOString() });
  } finally {
    clearInterval(holding);
  }
  must(await db.rpc("finish_job", mine));
  console.log("job", job.msg_id, outcome, `${Math.round(performance.now() - started)} ms`);
  return true;
}

let line: Promise<unknown> = Promise.resolve();

/** Works through what can be read now, and says how many that were. One at a time, also when two requests ask. */
export function drain(): Promise<number> {
  const until = Date.now() + BEGIN_MS;
  const mine = line.then(async () => {
    let jobs = 0;
    while (Date.now() < until && (await step())) jobs++;
    return jobs;
  });
  line = mine.catch(() => {});
  return mine;
}
