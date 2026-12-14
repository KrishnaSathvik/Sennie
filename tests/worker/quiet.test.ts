import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";

test("the speech library is told not to send usage data to Microsoft before it loads", () => {
  const script = `
    import { registerHooks } from "node:module";
    let when = "never loaded";
    registerHooks({ load(url, context, next) { if (url.includes("onnxruntime-node/dist/binding")) when = String(process.env.ORT_DISABLE_TELEMETRY); return next(url, context); } });
    await import(${JSON.stringify(new URL("../../worker/speech.ts", import.meta.url).href)});
    console.log(when);`;
  const { ORT_DISABLE_TELEMETRY: _, ...env } = process.env;
  assert.equal(execFileSync(process.execPath, ["--input-type=module", "-e", script], { env }).toString().trim(), "1");
});
