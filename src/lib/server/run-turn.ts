import "server-only";
import { listen, replyWith, type Answer, type Attachment, type Background, type Delivery, type Spent } from "@/lib/server/astra";
import { db, must } from "@/lib/server/db";
import { research } from "@/lib/server/research";
import { findTurn, removeFiles } from "@/lib/server/turns";
import { speak } from "@/lib/server/voice";
import { firstSentence, readStringField } from "@/lib/reply-stream";
import type { Measurement, Media, MediaKind, Turn, TurnEvent, VoiceId } from "@/lib/types";

export type MediaRow = Media & { path: string };

export type Job = {
  id: string;
  userId: string;
  conversationId: string;
  typed: string;
  media: MediaRow[];
  day: string;
  hour: number;
  voice: VoiceId;
  memoryOn: boolean;
  isPrivate: boolean;
  background: () => Promise<Background>;
};

type Send = (event: TurnEvent) => void;

/** One turn from media to saved. Throws when nothing could be saved. */
export async function runTurn(job: Job, send: Send): Promise<void> {
  const spent: Spent[] = [];
  const onSpent = (item: Spent) => void spent.push(item);
  let kept = false;
  try {
    const [background, attachments] = await Promise.all([job.background(), Promise.all(job.media.map(fetchMedia))]);
    const voice = speaker(job.voice, send, onSpent);

    let noticed = false;
    let answer = await listen(
      job.typed,
      attachments,
      background,
      (json) => {
        // Observations are whole once the next field starts.
        if (!noticed && json.includes('"look_up"')) {
          noticed = true;
          const notes = notesIn(json);
          if (notes.length > 0) send({ type: "heard", notes });
        }
        voice.follow(json);
      },
      onSpent,
    );

    let found: Awaited<ReturnType<typeof research>> | null = null;
    if (!voice.spoken() && (answer.look_up || answer.measure)) {
      const results: Record<string, unknown> = {};
      if (answer.look_up) {
        send({ type: "stage", stage: "researching" });
        found = await research(answer.look_up, onSpent).catch((error) => (console.error("research", String(error)), null));
        results.web = found ? found.found.map((item, index) => ({ title: item.title, publisher: item.publisher, text: found!.passages[index] })) : "The search did not work.";
      }
      if (answer.measure) {
        send({ type: "stage", stage: "measuring" });
        results.measurements = await measure(job.media, answer).catch((error) => (console.error("measure", String(error)), "It could not be measured right now."));
      }
      const reply = await replyWith(job.typed, answer, results, background, voice.follow, onSpent);
      answer = { ...answer, ...reply };
    }
    if (!voice.spoken()) throw new Error("Astra wrote no reply");

    const save = async (): Promise<Turn | null> => {
      if (job.isPrivate) return (kept = true), privateTurn(job, answer, found);
      if (!must(await db().rpc("save_turn", { p: payload(job, answer, found) }))) return null;
      kept = true;
      if (answer.opener && !answer.crisis) must(await db().from("turns").update({ opener: answer.opener.slice(0, 160) }).eq("id", job.id).select("id"));
      return (await findTurn(job.id, job.userId))!.turn;
    };
    const [turn] = await Promise.all([save(), voice.finished().then(() => send({ type: "voice-end" }))]);
    if (!turn) await dropMedia(job);
    await endClaim(job.id, kept, spent);
    if (job.isPrivate) await dropMedia(job);
    send(turn ? { type: "saved", turn } : { type: "cancelled" });
  } catch (error) {
    // The recording stays, so trying again does not mean saying it again. Unsent uploads are swept after a day.
    await endClaim(job.id, kept, spent);
    throw error;
  } finally {
    if (spent.length > 0) {
      const { error } = await db().from("usage_ledger").insert(
        spent.map((item) => ({ user_id: job.userId, turn_id: job.id, service: item.service, input_units: item.input, output_units: item.output, micro_usd: item.microUsd })),
      );
      if (error) console.error("ledger", error.message);
    }
  }
}

/** Speaks the reply while it is still being written: the first sentence, then the rest, in order. */
export function speaker(voice: VoiceId, send: Send, onSpent: (spent: Spent) => void) {
  const parts: Promise<void>[] = [];
  let spoken = "";
  const say = (words: string, delivery: Delivery) => {
    spoken += words;
    const ready = speak(words.trim(), voice, delivery, onSpent);
    parts.push(Promise.all([ready, parts.at(-1)]).then(([audio]) => send({ type: "voice", audio, text: words.trim() })));
    parts.at(-1)!.catch(() => {}); // Reported by finished().
  };
  return {
    follow(json: string) {
      const reply = readStringField(json, "reply");
      if (!reply || spoken.length === reply.value.length) return;
      const words = reply.done ? reply.value.slice(spoken.length) : spoken ? null : firstSentence(reply.value);
      if (words?.trim()) say(words, (readStringField(json, "delivery")?.value ?? "even") as Delivery);
    },
    spoken: () => spoken.trim() !== "",
    finished: () => Promise.all(parts),
  };
}

function notesIn(json: string): string[] {
  const list = json.slice(json.indexOf("["), json.lastIndexOf("]", json.indexOf('"look_up"')) + 1);
  try {
    return (JSON.parse(list) as { note: string }[]).slice(0, 2).map((item) => item.note);
  } catch {
    return [];
  }
}

async function fetchMedia(media: MediaRow): Promise<Attachment> {
  const blob = must(await db().storage.from("clips").download(media.path));
  return { kind: media.kind as MediaKind, type: media.type, seconds: media.seconds, bytes: Buffer.from(await blob.arrayBuffer()) };
}

const text = (value: string | null, most: number) => value?.trim().slice(0, most) || null;

/** Seconds from the model, kept inside the recording they point at. */
function span(media: MediaRow | undefined, start: number | null, end: number | null) {
  const most = Math.round((media?.seconds ?? 0) * 1000);
  if (start === null || most === 0) return { start_ms: null, end_ms: null };
  const from = Math.round(Math.min(Math.max(start * 1000, 0), most - 1));
  const to = end === null ? null : Math.round(Math.min(end * 1000, most));
  return { start_ms: from, end_ms: to !== null && to > from ? to : null };
}

/** Attachments are numbered from 1. With only one there is nothing to mix up. */
const pick = (job: Job, attachment: number | null) => job.media[(attachment ?? 1) - 1] ?? (job.media.length === 1 ? job.media[0] : undefined);

function payload(job: Job, answer: Answer, found: Awaited<ReturnType<typeof research>> | null) {
  const observations = answer.observations.slice(0, 4).flatMap((item) => {
    const media = pick(job, item.attachment);
    const description = text(item.note, 240);
    return description ? [{ media_id: media?.id ?? null, description, ...span(media, item.start, item.end), uncertainty: text(item.uncertainty, 160) }] : [];
  });
  // A talk about being in danger is kept, but never named, remembered or counted as a topic.
  if (answer.crisis) answer = { ...answer, activities: [], topics: [], memories: [], goals: [] };
  const activities = answer.activities.slice(0, 8).map((item) => {
    const media = pick(job, item.attachment);
    const at = span(media, item.start, item.end);
    return {
      media_id: media?.id ?? null,
      kind: item.kind,
      title: text(item.title, 80) ?? "",
      language: text(item.language, 12),
      // Without clear times, a part is the whole recording.
      start_ms: at.end_ms === null && media?.seconds ? 0 : at.start_ms,
      end_ms: at.end_ms ?? (media?.seconds ? Math.round(media.seconds * 1000) : null),
      project: text(item.project, 80),
      target: text(item.piece, 80),
    };
  });
  return {
    turn: {
      id: job.id,
      conversation_id: job.conversationId,
      user_id: job.userId,
      local_day: job.day,
      local_hour: job.hour,
      seconds: job.media.reduce((sum, item) => sum + item.seconds, 0),
      request_text: job.typed,
      transcript: answer.transcript,
      reply: answer.reply,
      delivery: answer.delivery,
      crisis: answer.crisis,
    },
    media: job.media.map((item) => item.id),
    observations,
    activities: activities.length > 0 ? activities : [{ media_id: job.media[0]?.id ?? null, kind: answer.crisis ? "personal_conversation" : "other", title: answer.crisis ? "A talk" : "", language: null, ...span(job.media[0], 0, job.media[0]?.seconds ?? null), project: null, target: null }],
    topics: [...new Set(answer.topics.map((name) => name.trim().slice(0, 60)).filter(Boolean))].slice(0, 3),
    memories: job.memoryOn ? answer.memories.slice(0, 3).flatMap((item) => (item.content.trim() ? [{ ...item, content: item.content.trim().slice(0, 300) }] : [])) : [],
    goals: answer.goals.slice(0, 2).flatMap((item) => (item.content.trim() ? [{ content: item.content.trim().slice(0, 200), activity_kind: item.kind }] : [])),
    research: found ? [{ query: found.query, credits: found.credits, sources: found.found }] : [],
  };
}

/** Shown once and stored nowhere. */
function privateTurn(job: Job, answer: Answer, found: Awaited<ReturnType<typeof research>> | null): Turn {
  const { observations } = payload(job, answer, null);
  return {
    id: job.id,
    conversationId: job.conversationId,
    createdAt: new Date().toISOString(),
    request: job.typed,
    transcript: answer.transcript,
    reply: answer.reply,
    crisis: answer.crisis,
    media: [],
    heard: observations.map((item) => ({ text: item.description, mediaId: null, startMs: null, endMs: null, uncertainty: item.uncertainty })),
    activities: [],
    sources: (found?.found ?? []).map((item, index) => ({ ...item, id: `private-${index}`, saved: false })),
    helpful: null,
  };
}

async function measure(media: MediaRow[], answer: Answer): Promise<Pick<Measurement, "label" | "value" | "unit" | "quality">[] | string> {
  const url = process.env.WORKER_URL;
  const item = media.find((each) => each.kind !== "image");
  if (!url || !item) return "It could not be measured right now. The numbers will be on the recording's page.";
  const index = media.indexOf(item);
  const response = await fetch(`${url}/measure`, {
    method: "POST",
    headers: { authorization: `Bearer ${process.env.WORKER_SECRET}`, "content-type": "application/json" },
    body: JSON.stringify({
      path: item.path,
      type: item.type,
      kind: item.kind,
      transcript: answer.transcript,
      segments: answer.activities
        .filter((each) => (each.attachment ?? 1) - 1 === index || media.length === 1)
        .map((each) => ({ kind: each.kind, startMs: Math.round((each.start ?? 0) * 1000), endMs: Math.round((each.end ?? item.seconds) * 1000) })),
    }),
    signal: AbortSignal.timeout(45_000),
  });
  if (!response.ok) throw new Error(`worker ${response.status}`);
  const { measurements } = (await response.json()) as { measurements: Measurement[] };
  return measurements.filter((each) => each.quality !== "unreliable").map(({ label, value, unit, quality }) => ({ label, value: Math.round(value * 10) / 10, unit, quality }));
}

async function dropMedia(job: Job): Promise<void> {
  if (job.media.length === 0) return;
  await removeFiles(job.media.map((item) => item.path));
  must(await db().from("media_assets").delete().eq("user_id", job.userId).in("id", job.media.map((item) => item.id)).select("id"));
}

async function endClaim(id: string, saved: boolean, spent: Spent[]): Promise<void> {
  const { error } = await db().rpc("end_turn", { p_turn: id, p_saved: saved, p_spent: spent.reduce((sum, item) => sum + item.microUsd, 0) });
  if (error) console.error("end turn", error.message); // It goes stale by itself.
}
