// Starts Lilt on this computer.
//   npm run dev        the real thing on 3001: real Astra, voice, pictures, files and Context.dev. Costs money, through
//                      scripts/gate.mjs, which refuses more than LILT_LOCAL_USD a day.
//   npm run dev:test   for the automated tests on 3002: the free stand-in, and never a paid service.
// They can run side by side. Neither ever turns into the other: when a real service fails, Lilt fails.
import { spawn } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const testing = process.argv[2] === "test";
const more = process.argv.slice(testing ? 3 : 2);
const GATE_PORT = 4032; // Not 4030 or 4031: those are for the quality tests, which have a limit of their own.
const STAND_IN_PORT = Number(process.env.STAND_IN_PORT ?? 4010);
// One person does all of a test, which is far more than a day allows. The real limits are in src/lib/budget.ts.
const ROOMY = { LILT_DAILY_USD: "2", LILT_NETWORK_DAILY_USD: "50", LILT_APP_DAILY_USD: "100" };
const children = [];
let stopping = false;

function stop(code) {
  if (stopping) return;
  stopping = true;
  for (const child of children) child.kill("SIGTERM");
  process.exitCode = code;
}
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => stop(0));

/** If one part stops, all of it stops: an app without its gate could only fail. */
function start(name, args, env = {}) {
  const child = spawn(process.execPath, args, { cwd: ROOT, stdio: "inherit", env: { ...process.env, ...env } });
  child.on("exit", (code) => {
    if (!stopping) console.error(`${name} stopped, so everything stops.`);
    stop(code ?? 1);
  });
  children.push(child);
}
const free = (port) =>
  new Promise((resolve) => {
    const server = createServer().once("error", () => resolve(false)).once("listening", () => server.close(() => resolve(true)));
    server.listen(port, "127.0.0.1");
  });
const answers = (url) => fetch(url).then((response) => response.ok, () => false);
async function until(url) {
  for (let tries = 0; tries < 50 && !stopping; tries++) {
    if (await answers(url)) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  if (!stopping) console.error(`${url} does not answer.`);
  stop(1);
}

const next = (port, ai, env = {}) =>
  start("The app", ["node_modules/next/dist/bin/next", "dev", "-p", String(port), ...more], { OPENAI_BASE_URL: ai, CONTEXT_DEV_BASE_URL: ai, ...env });

if (testing) {
  const standIn = `http://127.0.0.1:${STAND_IN_PORT}`;
  if (!(await answers(`${standIn}/calls`))) start("The stand-in", ["scripts/stand-in.mjs"], { STAND_IN_PORT: String(STAND_IN_PORT) });
  await until(`${standIn}/calls`);
  // Next writes its own folder into this file. Put it back, so that running the tests changes nothing.
  const types = `${ROOT}next-env.d.ts`;
  const before = existsSync(types) && readFileSync(types);
  if (before) process.on("exit", () => writeFileSync(types, before));
  // Keys that could not pay for anything, in case something ever goes around the stand-in.
  if (!stopping) next(3002, `${standIn}/v1`, { NEXT_DIST_DIR: ".next-test", OPENAI_API_KEY: "stand-in", CONTEXT_DEV_API_KEY: "stand-in", ...ROOMY });
} else {
  const files = [".env.local", ".env.development.local"].map((name) => ROOT + name).filter(existsSync);
  const settings = Object.assign({}, ...files.map((file) => parseEnv(readFileSync(file, "utf8"))), process.env);
  const limit = settings.LILT_LOCAL_USD || "2";
  if (!(Number(limit) > 0)) throw new Error("LILT_LOCAL_USD must be an amount in dollars, such as 2.");
  for (const key of ["OPENAI_API_KEY", "CONTEXT_DEV_API_KEY"]) if (!settings[key]) throw new Error(`${key} is not set in .env.local.`);
  if (!(await free(GATE_PORT))) throw new Error(`Port ${GATE_PORT} is taken. Lilt may already be running.`);
  start("The gate", ["scripts/gate.mjs"], { GATE_USD: limit, GATE_DAILY: "1", GATE_PORT: String(GATE_PORT), GATE_FILE: `${ROOT}.lilt-spent.json` });
  await until(`http://127.0.0.1:${GATE_PORT}/spent`);
  console.log(`Real AI. At most $${limit} a day: set LILT_LOCAL_USD in .env.development.local to change it.`);
  if (!stopping) next(3001, `http://127.0.0.1:${GATE_PORT}/v1`);
}
