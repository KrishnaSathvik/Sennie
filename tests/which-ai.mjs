// Asks the app which AI it uses, before a test says anything to it. This costs nothing.
import assert from "node:assert/strict";

/** Stops the test unless the app sends both services to `ai`, such as http://127.0.0.1:4010. */
export async function mustUse(app, ai) {
  const said = (await fetch(app, { method: "HEAD" }).catch(() => assert.fail(`${app} does not answer. Start it with: npm run dev:test`))).headers.get("x-lilt-ai");
  assert.equal(said, `${ai}/v1 ${ai}/v1`, `${app} does not use ${ai}, so this could spend real money or prove nothing. For the stand-in: npm run dev:test`);
}
