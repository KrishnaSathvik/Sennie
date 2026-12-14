// A recording goes through the app, the worker and the queue. Needs the worker (4020) running too.
// node --env-file=.env.development.local tests/measure.mjs
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mustUse } from "./which-ai.mjs";

const { NEXT_PUBLIC_SUPABASE_URL: SUPABASE, NEXT_PUBLIC_SUPABASE_KEY: PUBLIC } = process.env;
const APP = process.env.APP_URL ?? "http://localhost:3002";
assert.match(SUPABASE, /127\.0\.0\.1|localhost/, "only ever run this against a local database");
await mustUse(APP, process.env.STAND_IN_URL ?? "http://127.0.0.1:4010");
const folder = mkdtempSync(join(tmpdir(), "lilt-measure-"));
const path = join(folder, "scale.m4a");
// Plucked notes twice a second: 120 beats a minute.
const pitch = "261.63*pow(2,(mod(floor(t*2),5)*2)/12)";
execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", `aevalsrc='0.5*exp(-6*mod(t,0.5))*(sin(2*PI*${pitch}*t)+0.4*sin(4*PI*${pitch}*t))':d=16:s=44100`, path]);
const bytes = readFileSync(path);

execFileSync("docker", ["exec", "supabase_db_lilt", "psql", "-U", "postgres", "-qc", "delete from network_usage"]); // Earlier runs today count.
const signup = await (await fetch(`${SUPABASE}/auth/v1/signup`, { method: "POST", headers: { apikey: PUBLIC, "content-type": "application/json" }, body: "{}" })).json();
const call = (route, method = "GET", json) => fetch(`${APP}/api/${route}`, { method, headers: { authorization: `Bearer ${signup.access_token}`, "content-type": "application/json" }, body: json && JSON.stringify(json) });
try {
  const id = crypto.randomUUID();
  const start = await (await call("media/init", "POST", { id, kind: "audio", type: "audio/mp4", bytes: bytes.length, seconds: 16 })).json();
  await fetch(`${SUPABASE}/storage/v1/object/upload/sign/clips/${start.path}?token=${start.token}`, { method: "PUT", headers: { "content-type": "audio/mp4", "x-upsert": "true" }, body: bytes });
  assert.equal((await call("media/complete", "POST", { id, peaks: [0.2, 1] })).status, 200);
  const turn = crypto.randomUUID();
  const response = await call("turns", "POST", { id: turn, conversation: crypto.randomUUID(), text: "measure my piano tempo", media: [id], zone: "UTC", private: false });
  const last = JSON.parse((await response.text()).trim().split("\n").at(-1));
  console.log(last.turn.reply);
  assert.match(last.turn.reply, /\b(119|120|121)(\.\d)? /, "the reply says the measured number");
  let page;
  for (let at = 0; at < 60; at++) {
    page = await (await call(`recordings/${turn}`)).json();
    if (JSON.stringify(page).includes('"tempo')) break;
    await new Promise((done) => setTimeout(done, 1000));
  }
  console.log(JSON.stringify(page).slice(0, 1800));
  assert.match(JSON.stringify(page), /"tempo/, "the queue measured it too");
  console.log("passed");
} finally {
  await call("me", "DELETE");
  rmSync(folder, { recursive: true, force: true });
}
