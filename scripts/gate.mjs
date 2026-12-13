// Stands between Lilt and the paid services, for trying the real ones with a hard limit on money.
//   GATE_USD=2 node scripts/gate.mjs
// Then point OPENAI_BASE_URL and CONTEXT_DEV_BASE_URL at http://127.0.0.1:4030/v1. Each call is counted before it
// is sent, at the most it could cost, and refused once the limit could be passed. Nothing typed, said or secret is logged.
import { createServer } from "node:http";

const LIMIT = Number(process.env.GATE_USD);
if (!(LIMIT > 0)) throw new Error("Set GATE_USD to the most you want to spend, in dollars.");
// A little above the prices we know, in dollars for a million tokens.
const PRICE = { input: 10, output: 50 };
const MOST_OUTPUT = 8000;
const MOST_INPUT_USD = 0.2;
const LIVE = { openai: "https://api.openai.com/v1/", context: "https://api.context.dev/v1/" };

const kindOf = (path) =>
  ({ responses: "astra", "audio/speech": "voice", "web/search": "web", "web/scrape": "web" })[path] ?? (/^files(\/[\w-]+)?$/.test(path) ? "file" : null);

const count = { astra: 0, voice: 0, web: 0, file: 0, refused: 0 };
let spent = 0;
let held = 0;
const dollars = (amount) => `$${amount.toFixed(3)}`;

createServer(async (request, response) => {
  if (request.url === "/spent") return response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ limit: LIMIT, spent, held, ...count }));
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  let body = Buffer.concat(chunks);
  const path = request.url.replace(/^\/v1\//, "");
  const kind = kindOf(path);
  const refuse = (why) => {
    count.refused++;
    console.log(`refused: ${why}`);
    response.writeHead(402, { "content-type": "application/json" }).end(JSON.stringify({ error: { message: `gate: ${why}` } }));
  };
  if (!kind) return refuse("unknown address");

  let most = 0;
  if (kind === "astra") {
    const asked = JSON.parse(body);
    asked.max_output_tokens = Math.min(asked.max_output_tokens ?? MOST_OUTPUT, MOST_OUTPUT);
    body = Buffer.from(JSON.stringify(asked));
    most = MOST_INPUT_USD + (asked.max_output_tokens * PRICE.output) / 1e6;
  } else if (kind === "voice") most = JSON.parse(body).input.length * 20e-6;
  else if (kind === "web") most = 0.05;
  if (spent + held + most > LIMIT) return refuse(`${dollars(spent)} of ${dollars(LIMIT)} is spent, and this could cost ${dollars(most)}`);

  held += most;
  count[kind]++;
  let cost = most; // Until we know better.
  const started = Date.now();
  try {
    const type = request.headers["content-type"];
    const answer = await fetch((kind === "web" ? LIVE.context : LIVE.openai) + path, {
      method: request.method,
      headers: { authorization: request.headers.authorization, ...(type ? { "content-type": type } : {}) },
      body: body.length > 0 ? body : undefined,
    });
    response.writeHead(answer.status, { "content-type": answer.headers.get("content-type") ?? "application/json" });
    const parts = [];
    for await (const chunk of answer.body ?? []) {
      if (kind === "astra") parts.push(Buffer.from(chunk));
      response.write(chunk);
    }
    response.end();
    if (!answer.ok) cost = 0;
    else if (kind === "astra") {
      const usage = /"usage":\s*\{[^]*?"input_tokens":\s*(\d+)[^]*?"output_tokens":\s*(\d+)/.exec(Buffer.concat(parts).toString());
      if (usage) cost = (usage[1] * PRICE.input + usage[2] * PRICE.output) / 1e6;
    }
    console.log(`${kind} ${answer.status} ${Date.now() - started} ms, ${dollars(cost)}, ${dollars(spent + cost)} in all`);
  } catch (error) {
    console.log(`${kind} broke off: ${error.name}`);
    if (response.headersSent) response.end();
    else response.writeHead(502).end();
  } finally {
    held -= most;
    spent += cost;
  }
}).listen(4030, "127.0.0.1", () => console.log(`Gate on http://127.0.0.1:4030. It lets through at most ${dollars(LIMIT)}.`));
