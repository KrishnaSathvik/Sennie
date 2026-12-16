import { createHash, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { isActivityKind } from "../src/lib/activities.ts";
import { analyze, VERSION, type Segment } from "./analyze.ts";
import { lengthOf, Unmeasurable } from "./audio.ts";
import { holdAgainst, type Note } from "./notes.ts";
import { withRecording } from "./store.ts";

const MOST_BYTES = 256 * 1024;
const MOST_SEGMENTS = 20;

const hash = (text: string) => createHash("sha256").update(text).digest();

/** Only folders and a file name in the bucket: nothing that climbs out, no address, no query. */
export const isPlainPath = (path: unknown): path is string =>
  typeof path === "string" && path.length <= 300 && /^[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*(?:\.[A-Za-z0-9]+)?$/.test(path);

const isTime = (value: unknown) => value === null || (Number.isInteger(value) && (value as number) >= 0);

type Body = { path: string; transcript: string; segments: Segment[] };

function check(body: unknown): Body | null {
  if (typeof body !== "object" || body === null) return null;
  const { path, kind, transcript, segments } = body as Record<string, unknown>;
  if (!isPlainPath(path) || (kind !== "audio" && kind !== "video") || typeof transcript !== "string") return null;
  if (!Array.isArray(segments) || segments.length > MOST_SEGMENTS) return null;
  if (!segments.every((item) => item && isActivityKind(item.kind) && isTime(item.startMs) && isTime(item.endMs))) return null;
  return { path, transcript, segments: segments.map(({ kind, startMs, endMs, measure }) => ({ kind, startMs, endMs, measure: measure !== false })) };
}

type Listening = { path: string; sung: boolean; reference: Note[] };
const MOST_NOTES = 1000;

function checkNotes(body: unknown): Listening | null {
  if (typeof body !== "object" || body === null) return null;
  const { path, kind, sung, reference } = body as Record<string, unknown>;
  if (!isPlainPath(path) || (kind !== "audio" && kind !== "video") || typeof sung !== "boolean") return null;
  if (!Array.isArray(reference) || reference.length > MOST_NOTES) return null;
  const fine = (note: Note | null) => note && [note.startMs, note.endMs, note.midi].every((value) => Number.isFinite(value) && value >= 0 && value < 1e7);
  if (!reference.every(fine)) return null;
  return { path, sung, reference: reference.map(({ startMs, endMs, midi }) => ({ startMs, endMs, midi, level: 1 })) };
}

async function read(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of request as AsyncIterable<Buffer>) {
    bytes += chunk.length;
    if (bytes > MOST_BYTES) return null;
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString());
  } catch {
    return null;
  }
}

/** Does what waits in the queue and says how many jobs that were. */
type Work = () => Promise<number>;

async function answer(request: IncomingMessage, secret: Buffer, work: Work): Promise<[number, object]> {
  const route = `${request.method} ${request.url}`;
  if (route === "GET /health") return [200, { ok: true }];
  if (route !== "POST /measure" && route !== "POST /notes" && route !== "POST /length" && route !== "POST /work") return [404, { error: "not-found" }];
  if (!timingSafeEqual(hash(request.headers.authorization ?? ""), secret)) return [401, { error: "signed-out" }];
  if (route === "POST /work") {
    // Answered only when it is done: without a request under way, the machine it runs on may be put to sleep.
    return work().then((jobs): [number, object] => [200, { jobs }], (error) => (console.error("queue", error instanceof Error ? error.message : "unknown error"), [500, { error: "failed" }]));
  }
  const sent = await read(request);
  const listening = route === "POST /notes" ? checkNotes(sent) : null;
  const body = route === "POST /measure" ? check(sent) : null;
  const path = route === "POST /length" ? (sent as { path?: unknown } | null)?.path : null;
  const timed = isPlainPath(path) ? path : null;
  if (!body && !listening && !timed) return [400, { error: "bad-request" }];
  try {
    if (timed) return [200, { seconds: await withRecording(timed, lengthOf) }];
    if (listening) {
      const { path, sung, reference } = listening;
      const segment: Segment = { kind: sung ? "singing" : "instrument_practice", startMs: null, endMs: null };
      const { artifacts } = await withRecording(path, (file) => analyze(file, [segment], null, null));
      const notes = artifacts.notes ?? [];
      // A voice may sit an octave or two from the instrument it follows. That is still the same tune.
      const shifts = [0, -12, 12, -24].map((shift) => ({ shift, held: holdAgainst(notes, reference.map((note) => ({ ...note, midi: note.midi + shift }))) }));
      const { shift, held } = shifts.reduce((best, item) => (item.held && (!best.held || item.held.madeOut > best.held.madeOut) ? item : best));
      // Back to the pitches they were given to play.
      const match = held && { ...held, different: held.different.map((item) => ({ ...item, midi: item.midi - shift, heard: item.heard - shift })) };
      return [200, { notes: notes.slice(0, MOST_NOTES), match }];
    }
    if (!body) return [400, { error: "bad-request" }];
    // With the version, as readTurnsById writes it: only numbers measured the same way are compared.
    const { measurements, artifacts } = await withRecording(body.path, (file) => analyze(file, body.segments, body.transcript, null));
    return [200, { measurements: measurements.flatMap((items, segment) => items.map((item) => ({ ...item, method: `${item.method} ${VERSION}`, segment }))), notes: (artifacts.notes ?? []).slice(0, MOST_NOTES) }];
  } catch (error) {
    if (error instanceof Unmeasurable) return [422, { error: error.message }];
    console.error("measure", error instanceof Error ? error.message : "unknown error");
    return [500, { error: "failed" }];
  }
}

export function serve(secret: string, port: number, host: string, work: Work = async () => 0): Promise<Server> {
  const expected = hash(`Bearer ${secret}`);
  const server = createServer(async (request, response) => {
    const [status, body] = await answer(request, expected, work).catch((): [number, object] => [400, { error: "bad-request" }]);
    response.writeHead(status, { "content-type": "application/json", connection: "close" }).end(JSON.stringify(body));
  });
  return new Promise((resolve, reject) => server.once("error", reject).listen(port, host, () => resolve(server)));
}
