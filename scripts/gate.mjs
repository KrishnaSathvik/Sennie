// Stands between Sennie and the paid services, for trying the real ones with a hard limit on money.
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
// Dollars for a million tokens of Astra: new, written to its cache, read back from it, and out. Its thinking is part of what comes out.
const PRICE = { input: 8, written: 10, read: 0.4, output: 40 };
/** The tokens an answer says it took, or null. What it does not say about the cache counts as written, the dearest. */
function usageIn(text) {
  const found = /"usage":\s*(\{[^{}]*(?:\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\}[^{}]*)*\})/.exec(text);
  if (!found) return null;
  const { input_tokens: input, output_tokens: output, input_tokens_details: parts, output_tokens_details: out } = JSON.parse(found[1]);
  const read = parts?.cached_tokens ?? 0;
  const written = parts?.cache_write_tokens ?? input - read;
  return { input, output, read, written, thinking: out?.reasoning_tokens ?? 0 };
}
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
  ({ responses: "astra", "web/search": "web", "web/scrape": "web", "images/generations": "picture", "live/sessions": "live" })[path] ??
  (/^(files(\/[\w-]+)?|containers\/[\w-]+\/files\/[\w-]+\/content)$/.test(path) ? "file" : null);

// What each call to Astra took, for measuring. Numbers only, nothing anyone said.
const taken = [];
const count = { astra: 0, live: 0, voice: 0, web: 0, picture: 0, file: 0, refused: 0 };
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
  if (request.url === "/spent") return response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ limit: LIMIT, spent, held, ...count, taken }));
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
  let name = null;
  if (kind === "astra") {
    const asked = JSON.parse(body);
    asked.max_output_tokens = Math.min(asked.max_output_tokens ?? MOST_OUTPUT, MOST_OUTPUT);
    body = Buffer.from(JSON.stringify(asked));
    name = asked.text?.format?.name ?? "file";
    cut = breaking && asked.text?.format?.name === "make";
    extra = asked.tools?.some((tool) => tool.type === "code_interpreter") ? CONTAINER : 0;
    most = extra + MOST_INPUT_USD[asked.tools?.length ? "video" : "other"] + (asked.max_output_tokens * PRICE.output) / 1e6;
  } else if (kind === "web") most = WEB;
  else if (kind === "picture") most = PICTURE;
  else if (kind === "live") most = LIVE_AHEAD * LIVE_SECOND;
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
      if (kind === "astra" || kind === "picture" || kind === "live") parts.push(Buffer.from(chunk));
      // The rest is still read after a cut, so that what it cost is known.
      if (!cut || parts.length < 12) response.write(chunk);
      else if (!response.destroyed) response.destroy();
    }
    if (cut) console.log("broke off on purpose");
    response.end();
    if (!answer.ok) cost = 0;
    else if (kind === "live") {
      cost = 0; // From here on the call counts itself.
      follow(JSON.parse(Buffer.concat(parts).toString()).session.id, request.headers.authorization);
    }
    else if (kind === "astra" || kind === "picture") {
      const usage = usageIn(Buffer.concat(parts).toString());
      if (usage) {
        const { input, output, read, written, thinking } = usage;
        cost = ((input - read - written) * PRICE.input + written * PRICE.written + read * PRICE.read + output * PRICE.output) / 1e6 + extra;
        if (name) taken.push({ name, model: JSON.parse(body).model, id: /"id":\s*"(resp_\w+)"/.exec(Buffer.concat(parts).toString())?.[1], input, read, written, output, thinking, ms: Date.now() - started, usd: cost });
        console.log(`  ${name ?? kind}, in ${input}: ${read} read from the cache, ${written} written to it. out ${output}, ${thinking} of it thinking`);
      }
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

// A live call costs money for as long as it is open, with or without anyone looking after it. So the gate counts the
// seconds itself, ends the call when the money is used up, and ends one that has had no line from the app for a while.
const LIVE_SECOND = 0.05 / 60;
const LIVE_AHEAD = 30;
const ALONE = 25_000;
const talks = new Map();
const callUrl = (id) => `${LIVE.openai.replace(/^http/, "ws")}live/sessions/${id}/attach`;
function follow(id, authorization) {
  const talk = { began: Date.now(), reported: 15, lines: 0, alone: Date.now(), ahead: LIVE_AHEAD * LIVE_SECOND, paid: 0 };
  held += talk.ahead;
  talks.set(id, talk);
  const hangUp = (why) => {
    if (talk.ending) return;
    talk.ending = Date.now();
    console.log(`live call ended by the gate: ${why}`);
    const line = new WebSocket(callUrl(id), { headers: { authorization } });
    line.addEventListener("open", () => line.send(JSON.stringify({ type: "session.close", event_id: "gate" })));
    line.addEventListener("message", ({ data }) => heard(id, String(data)) && line.close());
    line.addEventListener("error", () => {});
  };
  talk.clock = setInterval(() => {
    const seconds = Math.max(talk.reported, (Date.now() - talk.began) / 1000);
    spent += seconds * LIVE_SECOND - talk.paid;
    talk.paid = seconds * LIVE_SECOND;
    keep();
    if (spent + held > LIMIT) hangUp("the money is used up");
    if (talk.lines === 0 && Date.now() - talk.alone > ALONE) hangUp("nobody looks after it");
    if (talk.ending && Date.now() - talk.ending > 10_000) closed(id, "without a last word");
  }, 1000);
}
function closed(id, how) {
  const talk = talks.get(id);
  if (!talk) return;
  clearInterval(talk.clock);
  talks.delete(id);
  held -= talk.ahead;
  const cost = Math.max(talk.reported * LIVE_SECOND, how ? talk.paid : 0);
  spent += cost - talk.paid;
  keep();
  console.log(`live ${Math.round(cost / LIVE_SECOND)} s${how ? ` ${how}` : ""}, ${dollars(cost)}, ${dollars(spent)} in all`);
}
/** True when that was the end of the call. */
function heard(id, text) {
  if (!/"session\.(usage\.updated|closed)"/.test(text.slice(0, 300))) return false;
  const event = JSON.parse(text);
  const talk = talks.get(id);
  if (talk && event.usage?.seconds) talk.reported = Math.max(15, event.usage.seconds);
  if (event.type !== "session.closed") return false;
  closed(id);
  return true;
}
/** The app's own line into a call, passed on as it is. */
function attach(id, request, socket, head) {
  lines.handleUpgrade(request, socket, head, (near) => {
    const talk = talks.get(id);
    talk.lines++;
    const far = new WebSocket(callUrl(id), { headers: { authorization: request.headers.authorization } });
    const early = [];
    let over = false;
    near.on("message", (data) => (far.readyState === WebSocket.OPEN ? far.send(String(data)) : early.push(String(data))));
    far.addEventListener("open", () => early.forEach((text) => far.send(text)));
    far.addEventListener("message", ({ data }) => {
      const text = String(data);
      heard(id, text);
      if (near.readyState === near.OPEN) near.send(text);
    });
    const close = () => {
      if (over) return;
      over = true;
      talk.lines--;
      talk.alone = Date.now();
      near.close();
      far.close();
    };
    near.on("close", close);
    near.on("error", close);
    far.addEventListener("close", close);
    far.addEventListener("error", close);
  });
}

// The voice is an open line instead of a request. Every piece it is asked to say is counted here like any other call.
const VOICE = { input: 10, output: 20 }; // Dollars for a million tokens. Words cost less than sound, so this is the most.
const VOICE_MODEL = "gpt-realtime-2.1-mini";
const lines = new WebSocketServer({ noServer: true });
server.on("upgrade", (request, socket, head) => {
  const { pathname, searchParams } = new URL(request.url, "http://gate");
  const call = /^\/v1\/live\/sessions\/([\w-]+)\/attach$/.exec(pathname)?.[1];
  if (call && talks.has(call)) return attach(call, request, socket, head);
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
