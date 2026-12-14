// Stands between Lilt and the paid services, for trying the real ones with a hard limit on money.
//   GATE_USD=2 node scripts/gate.mjs
// Then point OPENAI_BASE_URL and CONTEXT_DEV_BASE_URL at http://127.0.0.1:4030/v1. Each call is counted before it
// is sent, at the most it could cost, and refused once the limit could be passed. Nothing typed, said or secret is logged.
// To see what happens when making something breaks off halfway: /break cuts every such answer short, /mend stops that.
// Set GATE_FILE to keep the count in a file, so that stopping and starting again does not give a fresh limit.
// Set GATE_DAILY=1 to make it a limit for each day, which is how npm run dev uses it.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { WebSocketServer } from "ws";

const LIMIT = Number(process.env.GATE_USD);
if (!(LIMIT > 0)) throw new Error("Set GATE_USD to the most you want to spend, in dollars.");
// Dollars for a million tokens. Astra is $8 and $40, and $10 covers input it writes to its cache.
const PRICE = { input: 10, output: 40 };
// Answers are cut off here, so a lower one lets the last of the money be used.
const MOST_OUTPUT = Number(process.env.GATE_MOST_OUTPUT ?? 16_000);
// Nothing but video has come near 5,000 tokens, so these allow for twice that and more.
const MOST_INPUT_USD = { video: 0.2, other: 0.1 };
const CONTAINER = 0.03; // One short session that makes a file.
const PICTURE = 0.2; // Far more than one medium picture.
const WEB = 0.02; // One search or page. Paid in credits, so this is a careful guess.
const PORT = Number(process.env.GATE_PORT ?? 4030);
const FILE = process.env.GATE_FILE;
const LIVE = { openai: "https://api.openai.com/v1/", context: "https://api.context.dev/v1/" };

const kindOf = (path) =>
  ({ responses: "astra", "web/search": "web", "web/scrape": "web", "images/generations": "picture" })[path] ??
  (/^(files(\/[\w-]+)?|containers\/[\w-]+\/files\/[\w-]+\/content)$/.test(path) ? "file" : null);

const count = { astra: 0, voice: 0, web: 0, picture: 0, file: 0, refused: 0 };
const today = () => (process.env.GATE_DAILY ? new Date().toLocaleDateString("en-CA") : null);
let day = today();
const saved = FILE && existsSync(FILE) ? JSON.parse(readFileSync(FILE, "utf8")) : null;
let spent = saved && (saved.day ?? null) === day ? saved.spent : 0;
let held = 0;
let breaking = false;
const dollars = (amount) => `$${amount.toFixed(3)}`;

const keep = () => FILE && writeFileSync(FILE, JSON.stringify({ limit: LIMIT, day, spent: spent + held }));

const server = createServer(async (request, response) => {
  if (day !== today()) [day, spent] = [today(), 0];
  if (request.url === "/spent") return response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ limit: LIMIT, spent, held, ...count }));
  if (request.url === "/break" || request.url === "/mend") {
    breaking = request.url === "/break";
    return response.writeHead(200).end();
  }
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
  let extra = 0;
  let cut = false;
  if (kind === "astra") {
    const asked = JSON.parse(body);
    asked.max_output_tokens = Math.min(asked.max_output_tokens ?? MOST_OUTPUT, MOST_OUTPUT);
    body = Buffer.from(JSON.stringify(asked));
    cut = breaking && asked.text?.format?.name === "make";
    extra = asked.tools?.some((tool) => tool.type === "code_interpreter") ? CONTAINER : 0;
    most = extra + MOST_INPUT_USD[asked.tools?.length ? "video" : "other"] + (asked.max_output_tokens * PRICE.output) / 1e6;
  } else if (kind === "web") most = WEB;
  else if (kind === "picture") most = PICTURE;
  if (spent + held + most > LIMIT) return refuse(`${dollars(spent)} of ${dollars(LIMIT)} is spent, and this could cost ${dollars(most)}`);

  held += most;
  keep(); // What is held counts as spent until it is settled, in case this stops halfway.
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
      if (kind === "astra" || kind === "picture") parts.push(Buffer.from(chunk));
      // The rest is still read after a cut, so that what it cost is known.
      if (!cut || parts.length < 12) response.write(chunk);
      else if (!response.destroyed) response.destroy();
    }
    if (cut) console.log("broke off on purpose");
    response.end();
    if (!answer.ok) cost = 0;
    else if (kind === "astra" || kind === "picture") {
      const usage = /"usage":\s*\{[^]*?"input_tokens":\s*(\d+)[^]*?"output_tokens":\s*(\d+)/.exec(Buffer.concat(parts).toString());
      if (usage) cost = (usage[1] * PRICE.input + usage[2] * PRICE.output) / 1e6 + extra;
    }
    console.log(`${kind} ${answer.status} ${Date.now() - started} ms, ${dollars(cost)}, ${dollars(spent + cost)} in all`);
  } catch (error) {
    console.log(`${kind} broke off: ${error.name}`);
    if (response.headersSent) response.end();
    else response.writeHead(502).end();
  } finally {
    held -= most;
    spent += cost;
    keep();
  }
});

// The voice is an open line instead of a request. Every piece it is asked to say is counted here like any other call.
const VOICE = { input: 10, output: 20 }; // Dollars for a million tokens. Words cost less than sound, so this is the most.
const VOICE_MODEL = "gpt-realtime-2.1-mini";
const lines = new WebSocketServer({ noServer: true });
server.on("upgrade", (request, socket, head) => {
  const { pathname, searchParams } = new URL(request.url, "http://gate");
  if (pathname !== "/v1/realtime" || searchParams.get("model") !== VOICE_MODEL) return count.refused++, socket.end("HTTP/1.1 402 Payment Required\r\n\r\n");
  lines.handleUpgrade(request, socket, head, (near) => {
    const far = new WebSocket(`${LIVE.openai.replace(/^http/, "ws")}realtime?model=${VOICE_MODEL}`, { headers: { authorization: request.headers.authorization } });
    const early = [];
    let open = null; // What the piece being said could cost.
    const end = (cost, how) => {
      if (open === null) return;
      held -= open;
      spent += cost;
      open = null;
      keep();
      console.log(`voice ${how}, ${dollars(cost)}, ${dollars(spent)} in all`);
    };
    near.on("message", (data) => {
      if (day !== today()) [day, spent] = [today(), 0];
      const text = String(data);
      const event = JSON.parse(text);
      if (event.type === "response.create") {
        const most = (Math.min(event.response?.max_output_tokens ?? 4096, 4096) * VOICE.output + text.length * VOICE.input) / 1e6;
        if (open !== null || spent + held + most > LIMIT) {
          count.refused++;
          console.log(`refused: ${dollars(spent)} of ${dollars(LIMIT)} is spent, and saying this could cost ${dollars(most)}`);
          return near.send(JSON.stringify({ type: "error", error: { code: "gate" } }));
        }
        held += open = most;
        count.voice++;
        keep();
      }
      if (far.readyState === WebSocket.OPEN) far.send(text);
      else early.push(text);
    });
    far.addEventListener("open", () => early.forEach((text) => far.send(text)));
    far.addEventListener("message", ({ data }) => {
      const event = JSON.parse(String(data));
      if (event.type === "response.done") {
        const usage = event.response?.usage;
        end(usage ? (usage.input_tokens * VOICE.input + usage.output_tokens * VOICE.output) / 1e6 : open, event.response?.status);
      }
      if (near.readyState === near.OPEN) near.send(String(data));
    });
    const close = () => {
      if (open !== null) end(open, "broke off");
      near.close();
      far.close();
    };
    near.on("close", close);
    near.on("error", close);
    far.addEventListener("close", close);
    far.addEventListener("error", close);
  });
});

server.listen(PORT, "127.0.0.1", () => console.log(`Gate on http://127.0.0.1:${PORT}. ${dollars(spent)} of ${dollars(LIMIT)} is spent.`));
