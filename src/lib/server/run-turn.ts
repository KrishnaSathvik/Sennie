import "server-only";
import { listen, replyWith, type Answer, type Attachment, type Background, type Delivery, type Original } from "@/lib/server/astra";
import { db, must } from "@/lib/server/db";
import { recall } from "@/lib/server/background";
import { adjustedState, CREATION_FIELDS, toCreation, type CreationRow } from "@/lib/server/creations";
import { numbersOf, sinceBefore, type Measured, type Part } from "@/lib/server/before";
import { earlierOne, type Earlier } from "@/lib/server/earlier";
import { newGoals, worthKeeping } from "@/lib/server/memories";
import { settle, within, writeDown, type Means } from "@/lib/server/money";
import { insightsOn } from "@/lib/server/patterns";
import { readPage, research, type Visit } from "@/lib/server/research";
import { findTurn, removeFiles } from "@/lib/server/turns";
import { openVoice } from "@/lib/server/voice";
import { askWorker, MEASURING } from "@/lib/server/worker";
import { addressIn, firstSentence, passages, readStringField, speakable } from "@/lib/reply-stream";
import type { Creation, Music } from "@/lib/blocks";
import { PLAIN_HELP, type Danger } from "@/lib/help";
import { holdFor, MOST_MEDIA, OverLimit, surely } from "@/lib/budget";
import { formatMetric, METRICS } from "@/lib/metrics";
import { expected, noteName, sharpsIn } from "@/lib/score";
import type { Artifacts, Measurement, Media, MediaKind, Turn, TurnEvent, VoiceId, Written } from "@/lib/types";

export type MediaRow = Media & { path: string; /** From an earlier message. It stays where it is. */ again?: boolean };

export type Job = {
  id: string;
  userId: string;
  conversationId: string;
  typed: string;
  media: MediaRow[];
  day: string;
  hour: number;
  /** Where their phone's clock says they are. Only for help numbers. */
  country: string | null;
  /** Null when nobody wants to hear it. Then no speech is made, and nothing is paid for it. */
  voice: VoiceId | null;
  memoryOn: boolean;
  isPrivate: boolean;
  zone: string;
  background: () => Promise<Background & { made: Creation[] }>;
  /** The piece this recording is a try at. */
  practice: (Creation & { block: Music }) | null;
  /** Which of the recordings is the try. */
  tried?: string;
  means: Means;
  /** Sound from a live call, held only in memory. Astra hears it only when it asks to, and taking it uses it up. */
  sound?: { seconds: number; take: () => Attachment | null };
  /** The live call this was said in. The call pays for it, and `typed` is what it heard them say. */
  call?: { claim: string; id: string; seconds: () => number };
};

/** What they wrote. In a call nobody writes. */
const wrote = (job: Job) => (job.call ? "" : job.typed);

type Send = (event: TurnEvent) => void;
type Stage = Extract<TurnEvent, { type: "stage" }>["stage"];

/** Their phone gives up after half a minute of silence, and measuring can take longer. */
async function showing<T>(send: Send, stage: Stage, work: () => Promise<T>): Promise<T> {
  send({ type: "stage", stage });
  const alive = setInterval(() => send({ type: "stage", stage }), 10_000);
  return work().finally(() => clearInterval(alive));
}

/** One turn from media to saved. Throws when nothing could be saved. */
export async function runTurn(job: Job, send: Send): Promise<void> {
  const { means } = job;
  let kept = false;
  const voice = speaker(job.voice, send, means);
  try {
    const [background, attachments] = await Promise.all([job.background(), Promise.all(job.media.map(fetchMedia))]);
    if (job.sound?.seconds) background.callSound = job.sound.seconds;
    // What is attached anyway is not offered a second time.
    background.shared = background.shared.filter((item) => !job.media.some((media) => media.id === item.id));
    const attempt = job.practice && (await showing(send, "comparing", () => heldAgainst(job, job.practice!)));

    let noticed = false;
    let answer = await listen(
      job.typed,
      attachments,
      background,
      attempt?.told ?? null,
      (json) => {
        // Observations and danger are whole once the first thing to look up starts. In danger, the numbers come instead.
        if (!noticed && json.includes('"look_up"')) {
          noticed = true;
          const danger = readStringField(json, "danger")?.value as Danger | undefined;
          const notes = danger ? [] : notesIn(json);
          if (danger) send({ type: "help", danger, country: countryIn(readStringField(json, "country")?.value, job.country) });
          if (notes.length > 0) send({ type: "heard", notes });
        }
        voice.follow(json);
      },
      means,
    );

    let more: Extra = { visits: [], numbers: [], originals: [] };
    if (!voice.spoken()) {
      const { danger } = answer;
      const gathered = danger ? null : await gather(job, answer, background.shared, send);
      if (gathered) more = gathered;
      if (gathered?.results || danger) {
        const follow = (json: string) => voice.follow(json, danger);
        const results = gathered?.results ?? { safety: "They may be in danger. Nothing was looked up." };
        // The call's sound goes along like an earlier one, but it was never saved and is not counted as looked at again.
        const heard = more.heard ? [{ ...more.heard, line: more.heard.heard! }] : [];
        const again = answer.measure && "notes_heard" in results;
        const reply = await replyWith(job.typed, answer, results, background, follow, means, { now: attachments, originals: [...more.originals, ...heard], again })
          .catch((error) => {
            // Nothing was asked or paid yet. The notes and numbers still answer them, and it says so.
            if (!(error instanceof OverLimit) || (more.originals.length + heard.length === 0 && !again)) throw error;
            const told = { ...results, ...(more.originals.length > 0 ? { originals: NO_ROOM } : {}), ...(heard.length > 0 ? { call_sound: CALL_NO_ROOM } : {}) };
            more.originals = [];
            more.heard = null;
            return replyWith(job.typed, answer, told, background, follow, means);
          })
          .catch((error) => {
            if (!danger || voice.spoken()) throw error;
            console.error("reply", String(error));
            return { delivery: "soft" as const, reply: PLAIN_HELP[danger], written: null, make: null };
          });
        answer = { ...answer, ...reply };
        voice.follow(JSON.stringify(reply), danger); // Does nothing when it has all been said.
      }
    }
    if (!voice.spoken()) throw new Error("Astra wrote no reply");
    answer = { ...answer, reply: speakable(answer.reply) }; // Kept as it was spoken.
    // Astra sometimes copies what was typed. Without a recording nothing was said, and it would show twice.
    if (!job.media.some((item) => item.kind !== "image" && !item.again)) answer.transcript = job.call ? job.typed : "";
    const shut = answer.danger !== null || answer.sensitive || background.afterDanger;
    // Two different counts of the same notes would only confuse.
    const written = writtenFor(answer, [...(attempt?.numbers ?? []), ...more.numbers.filter((item) => !attempt?.match || item.label !== METRICS.note_count.label)]);
    const making = answer.danger ? null : text(answer.make, 1500);
    const changing = answer.adjust && !answer.danger ? background.made[Math.round(answer.adjust.item) - 1] : undefined;
    const state = changing && adjustedState(changing, answer.adjust!);

    const match = attempt?.match;
    const measured = !shut && job.practice && match && (await insightsOn(job.userId)) ? { id: job.practice.id, ...match } : null;

    const save = async (): Promise<Turn | null> => {
      const news = {
        ...(changing && state ? { adjusted: { id: changing.id, state } } : {}),
        ...(measured ? { tried: { id: measured.id, result: { at: new Date().toISOString(), turnId: job.isPrivate ? null : job.id, right: share(measured), timingMs: measured.deviationMs } } } : {}),
      };
      if (job.isPrivate) return (kept = true), { ...privateTurn(job, answer, more.visits, written), making, ...news };
      const row = payload(job, answer, more.visits, background.afterDanger);
      const p = { ...row, memories: await worthKeeping(job.userId, row.memories), goals: await newGoals(job.userId, row.goals) };
      // A note they have just corrected or changed goes, so the two never stand side by side. Only one Astra saw, and only theirs.
      const replaced = job.memoryOn ? [...new Set(p.memories.flatMap((item) => (item.replaces === null ? [] : [background.memoryIds[Math.round(item.replaces) - 1]])))].filter(Boolean) : [];
      if (!must(await (job.call ? db().rpc("save_said", { p_call: job.call.claim, p, p_talk: job.call.id, p_seconds: job.call.seconds() }) : db().rpc("save_turn", { p })))) return null;
      kept = true;
      if (replaced.length > 0) {
        const { error } = await db().from("memories").delete().eq("user_id", job.userId).in("id", replaced);
        if (error) console.error("replaced memory", error.message);
      }
      const looked = [...job.media.filter((item) => item.again), ...more.originals].map((item) => item.id);
      if (written || making || looked.length > 0) must(await db().from("turns").update({ written, making, looked }).eq("id", job.id).select("id"));
      // The reply is safe by now. If one of these fails, only the extra is missing.
      if (changing && state) await setDifferently(job, changing, state).catch((error) => console.error("adjust", String(error)));
      if (measured) {
        const { error } = await db().from("creation_tries").insert({ user_id: job.userId, creation_id: measured.id, turn_id: job.id, right_notes: share(measured), timing_ms: measured.deviationMs });
        if (error) console.error("try", error.message);
      }
      return { ...(await findTurn(job.id, job.userId))!.turn, ...news };
    };
    const [turn] = await Promise.all([save(), voice.finished().then(() => send({ type: "voice-end" }))]);
    if (!turn) await dropMedia(job);
    if (!job.call) await settle(job.id, means.purse, kept);
    if (job.isPrivate) await dropMedia(job);
    send(turn ? { type: "saved", turn } : { type: "cancelled" });
  } catch (error) {
    // The recording stays, so trying again does not mean saying it again. Unsent uploads are swept after a day.
    await voice.finished(); // What is being said is being paid for.
    if (!job.call) await settle(job.id, means.purse, kept);
    throw error;
  } finally {
    voice.close();
    if (!job.call) await writeDown(job.userId, job.id, means.purse);
  }
}

/** Speaks the reply while it is still being written: the first sentence, then the rest, in order. Without a voice, each sentence goes out as words the moment it is whole. */
export function speaker(who: VoiceId | null, send: Send, means: Means) {
  const voice = who && openVoice(who, means);
  const parts: Promise<void>[] = [];
  let spoken = "";
  const say = (words: string, delivery: Delivery) => {
    spoken += words;
    const clean = speakable(words);
    if (!clean) return;
    send({ type: "text", text: clean }); // To be read at once. Its sound follows, if they want to hear it.
    const ready = voice ? voice.say(clean, delivery) : null;
    parts.push(Promise.all([ready, parts.at(-1)]).then(([audio]) => void (voice && send({ type: "voice", audio: audio!, text: clean }))));
  };
  return {
    follow(json: string, known: Danger | null = null) {
      const reply = readStringField(json, "reply");
      if (!reply || spoken.length === reply.value.length) return;
      const rest = reply.value.slice(spoken.length);
      const words = reply.done ? rest : spoken && voice ? null : firstSentence(rest);
      if (!words?.trim()) return;
      const delivery = (readStringField(json, "delivery")?.value ?? "even") as Delivery;
      // Hard or urgent: one sentence at a time, so that none is left out.
      const careful = known || readStringField(json, "danger") || delivery === "soft" || delivery === "clear";
      for (const part of passages(words, careful ? 0 : 130)) say(part, delivery);
    },
    spoken: () => parts.length > 0,
    finished: () => Promise.all(parts),
    close: () => voice?.close(),
  };
}

function notesIn(json: string): string[] {
  const list = json.slice(json.indexOf("["), json.lastIndexOf("]", json.indexOf('"intent"')) + 1);
  try {
    return (JSON.parse(list) as { note: string }[]).slice(0, 2).map((item) => item.note);
  } catch {
    return [];
  }
}

async function fetchMedia(media: Pick<MediaRow, "kind" | "type" | "seconds" | "path" | "again">): Promise<Attachment> {
  const blob = must(await db().storage.from("clips").download(media.path));
  return { kind: media.kind as MediaKind, type: media.type, seconds: media.seconds, bytes: Buffer.from(await blob.arrayBuffer()), again: media.again };
}

/** A country they named themselves wins over their phone's clock. */
const countryIn = (said: string | null | undefined, here: string | null) => (said && /^[A-Za-z]{2}$/.test(said.trim()) ? said.trim().toUpperCase() : here);

const text = (value: string | null, most: number) => value?.trim().slice(0, most) || null;

/** Seconds from the model, kept inside the recording they point at. */
function span(media: MediaRow | undefined, start: number | null, end: number | null) {
  const most = Math.round((media?.seconds ?? 0) * 1000);
  if (start === null || most === 0) return { start_ms: null, end_ms: null };
  const from = Math.round(Math.min(Math.max(start * 1000, 0), most - 1));
  const to = end === null ? null : Math.round(Math.min(end * 1000, most));
  return { start_ms: from, end_ms: to !== null && to > from ? to : null };
}

/** Attachments are numbered from 1. With only one there is nothing to mix up. Without a number among several, it belongs to none. */
const pick = (job: Job, attachment: number | null) => (attachment === null ? (job.media.length === 1 ? job.media[0] : undefined) : job.media[Math.round(attachment) - 1]);

/** The separate parts of what they shared, with times inside the recording they belong to. */
function partsOf(job: Job, answer: Answer): Part[] {
  return answer.activities.slice(0, 8).map((item) => {
    const media = pick(job, item.attachment);
    const at = span(media, item.start, item.end);
    return {
      media_id: media?.id ?? null,
      kind: item.kind,
      label: text(item.label, 40),
      title: text(item.title, 80) ?? "",
      language: text(item.language, 12),
      // Without clear times, a part is the whole recording.
      start_ms: at.end_ms === null && media?.seconds ? 0 : at.start_ms,
      end_ms: at.end_ms ?? (media?.seconds ? Math.round(media.seconds * 1000) : null),
      project: text(item.project, 80),
      target: text(item.piece, 80),
      measure: item.measure,
    };
  });
}

function payload(job: Job, answer: Answer, visits: Visit[], afterDanger = false) {
  const nothing: Part = { media_id: null, kind: "other", label: null, title: "", language: null, start_ms: null, end_ms: null, project: null, target: null, measure: false };
  const observations = answer.observations.slice(0, 4).flatMap((item) => {
    const media = pick(job, item.attachment);
    const description = text(item.note, 240);
    return description ? [{ media_id: media?.id ?? null, description, ...span(media, item.start, item.end), uncertainty: text(item.uncertainty, 160) }] : [];
  });
  // A talk about danger or something painful is kept, but never named, remembered or counted. save_turn holds to this too.
  const { danger } = answer;
  const shut = danger !== null || answer.sensitive || afterDanger;
  if (shut) answer = { ...answer, activities: [], topics: [], goals: [], memories: danger ? [] : answer.memories.filter((item) => item.asked) };
  // What they shared before was counted then.
  const now = job.media.filter((item) => !item.again);
  const before = new Set(job.media.filter((item) => item.again).map((item) => item.id));
  const activities = partsOf(job, answer).filter((part) => !part.media_id || !before.has(part.media_id));
  return {
    turn: {
      id: job.id,
      conversation_id: job.conversationId,
      user_id: job.userId,
      local_day: job.day,
      local_hour: job.hour,
      seconds: now.reduce((sum, item) => sum + item.seconds, 0),
      request_text: wrote(job),
      transcript: answer.transcript,
      reply: answer.reply,
      delivery: answer.delivery,
      crisis: danger !== null,
      danger,
      country: danger && countryIn(answer.country, job.country),
      sensitive: shut,
    },
    media: now.map((item) => item.id),
    observations: danger ? [] : observations,
    activities: activities.length > 0 ? activities : [{ ...nothing, media_id: now[0]?.id ?? null, ...(shut ? { kind: "personal_conversation" as const, title: "A talk" } : {}), ...span(now[0], 0, now[0]?.seconds ?? null) }],
    topics: [...new Set(answer.topics.map((name) => name.trim().slice(0, 60)).filter(Boolean))].slice(0, 3),
    memories: job.memoryOn ? answer.memories.slice(0, 3).flatMap((item) => (item.content.trim() ? [{ kind: item.kind, content: item.content.trim().slice(0, 300), asked: item.asked, replaces: item.replaces }] : [])) : [],
    goals: answer.goals.slice(0, 2).flatMap((item) => (item.content.trim() ? [{ content: item.content.trim().slice(0, 200), activity_kind: item.kind }] : [])),
    research: visits.map(({ query, credits, found }) => ({ query, credits, sources: found })),
  };
}

/** Shown once and stored nowhere. */
function privateTurn(job: Job, answer: Answer, visits: Visit[], written: Written | null): Turn {
  const { observations } = payload(job, answer, []);
  return {
    id: job.id,
    conversationId: job.conversationId,
    createdAt: new Date().toISOString(),
    request: wrote(job),
    transcript: answer.transcript,
    reply: answer.reply,
    written,
    crisis: answer.danger !== null,
    danger: answer.danger,
    country: answer.danger && countryIn(answer.country, job.country),
    media: [],
    looked: [],
    heard: observations.map((item) => ({ text: item.description, mediaId: null, startMs: null, endMs: null, uncertainty: item.uncertainty })),
    activities: [],
    sources: visits.flatMap((visit) => visit.found).map((item, index) => ({ ...item, id: `private-${index}`, saved: false })),
    helpful: null,
    made: [],
    making: null,
  };
}

/** New settings on something they already have. From an earlier talk, it comes along into this one. */
async function setDifferently(job: Job, item: Creation, state: Creation["state"]): Promise<void> {
  const here = must(await db().from("turns").select("id").eq("id", item.turnId).eq("conversation_id", job.conversationId)).length > 0;
  if (here) {
    must(await db().from("creations").update({ state }).eq("id", item.id).eq("user_id", job.userId).select("id"));
    return;
  }
  if (item.file) return; // Its one file belongs to that talk and goes when it goes.
  must(await db().from("creations").insert({ user_id: job.userId, turn_id: job.id, root: item.root, version: item.version, block: item.block, state }).select("id"));
}

type Held = { written: number; madeOut: number; different: { startMs: number; midi: number; heard: number }[]; deviationMs: number | null };
type Attempt = { told: string; match: Held | null; numbers: Written["numbers"] };
const MOST_DIFFERENT = 3;
/** Kept with a try, but never shown: it says as much about the app as about them. */
const share = ({ madeOut, written }: Held) => (madeOut / written) * 100;

/** Holds a recorded try against the notes they were given, with what they had switched off left out. */
async function heldAgainst(job: Job, piece: Creation & { block: Music }): Promise<Attempt> {
  const what = `It is their try at "${piece.block.title}", which you made.`;
  // The recording they made as the try, never another one that came with it.
  const fresh = job.media.filter((item) => item.kind !== "image" && !item.again);
  const media = job.tried ? fresh.find((item) => item.id === job.tried) : fresh.length === 1 ? fresh[0] : undefined;
  const tempo = piece.state.tempo ?? piece.block.tempo;
  const reference = expected(piece.block, piece.state.muted ?? [], piece.state.loop, tempo);
  try {
    if (!media) throw new Error("nothing to hear");
    const { match } = await notesHeard(media, within(job.means.until, MEASURING), reference);
    if (!match) return { told: `${what} It could not be held against the notes: too few were clear.`, match: null, numbers: [] };
    const { beats, key } = piece.block;
    const name = (midi: number) => noteName(midi, sharpsIn(key) < 0);
    const byPlace = new Map<string, string>();
    for (const item of match.different) {
      const beat = (item.startMs * tempo) / 60_000 + 0.01;
      const where = `Bar ${(piece.state.loop?.[0] ?? 0) + Math.floor(beat / beats) + 1}, beat ${Math.floor(beat % beats) + 1}`;
      byPlace.set(where, [byPlace.get(where), `sounded like ${name(item.heard)}, written ${name(item.midi)}`].filter(Boolean).join("; "));
    }
    const places = [...byPlace].slice(0, MOST_DIFFERENT);
    const numbers: Written["numbers"] = [
      { label: "Notes the app could make out", value: `${match.madeOut} of ${match.written}`, before: null, rough: false },
      ...places.map(([label, what]) => ({ label, value: what.replace(/^s/, "S"), before: null, rough: false })),
    ];
    const last = piece.tries.at(-1)?.timingMs;
    if (match.deviationMs !== null) numbers.push({ label: "Notes usually early or late by", value: formatMetric("timing_deviation", match.deviationMs), before: last != null ? formatMetric("timing_deviation", last) : null, rough: true });
    const told = [
      `The app made out ${match.madeOut} of the ${match.written} notes as written. That is a limit of the app, not a score: it misses notes in perfect takes too, so never say that the others were missed or wrong, and never turn it into a grade.`,
      places.length > 0 ? `Likely played differently: ${places.map(([where, what]) => `${where}, ${what}`).join(". ")}.` : "It heard no other note in place of a written one, which does not prove that every note was right.",
      match.deviationMs !== null && `From note to note they were usually early or late by ${formatMetric("timing_deviation", match.deviationMs)}${last != null ? `, ${formatMetric("timing_deviation", last)} last time` : ""}, estimated.`,
    ];
    return { told: `${what} ${told.filter(Boolean).join(" ")} These are on the screen.`, match, numbers };
  } catch (error) {
    console.error("try", String(error));
    return { told: `${what} It could not be held against the notes this time.`, match: null, numbers: [] };
  }
}

/** The notes a program can make out in a recording, and how they match the ones it was given. */
export async function notesHeard(
  media: { path: string; kind: MediaKind },
  signal: AbortSignal,
  reference: object[] = [],
  sung = false,
): Promise<{ notes: NonNullable<Artifacts["notes"]>; match: Attempt["match"] }> {
  const response = await askWorker("/notes", { path: media.path, kind: media.kind, sung, reference }, signal);
  if (!response.ok) throw new Error(`worker ${response.status}`);
  return response.json();
}

/** One of the pieces they have, for recording a try. */
export async function findPiece(id: string, userId: string): Promise<(Creation & { block: Music }) | null> {
  const row = must(await db().from("creations").select(CREATION_FIELDS).eq("id", id).eq("user_id", userId)).at(0) as unknown as CreationRow | undefined;
  if (row?.block.type !== "music") return null;
  const piece = toCreation(row);
  // Tries at any version of it are the history of the same exercise.
  const all = must(await db().from("creations").select(CREATION_FIELDS).eq("root", piece.root).eq("user_id", userId)) as unknown as CreationRow[];
  return { ...piece, block: row.block, tries: all.flatMap((item) => toCreation(item).tries).sort((a, b) => a.at.localeCompare(b.at)) };
}

type Extra = {
  visits: Visit[];
  numbers: Written["numbers"];
  /** Earlier ones that go along with the reply as sound or picture. */
  originals: (Original & { id: string })[];
  /** The call's own last seconds, which Astra asked to hear. Kept nowhere. */
  heard?: Attachment | null;
};

const PRIVATE = "This is a private talk, so nothing from before is looked at.";
const FORGETFUL = "They turned memory off in Settings, so nothing from other talks is looked at.";
const NO_ROOM = "Today's limit leaves too little to hear or see the earlier one again, so it is not attached. Go by the notes and measurements, and say so.";
const CALL_NO_ROOM = "Today's limit leaves too little to listen to the call's sound. Say you could not listen to it this time.";
const GONE = "The earlier one could not be opened. It may have been deleted. Go by the notes and measurements, and say so.";

/** Does what Astra asked for before replying. One thing going wrong becomes a result it can be honest about. */
async function gather(job: Job, answer: Answer, shared: Earlier[], send: Send): Promise<Extra & { results: object | null }> {
  const results: Record<string, unknown> = {};
  const more: Extra = { visits: [], numbers: [], originals: [] };
  const past = job.isPrivate ? PRIVATE : job.memoryOn ? null : FORGETFUL;
  const visit = async (work: Promise<Visit>) => {
    const done = await work;
    more.visits.push(done);
    return done.found.map((item, index) => ({ title: item.title, publisher: item.publisher, text: done.passages[index] }));
  };
  const step = async (name: string, stage: Stage, work: () => Promise<unknown>, problem: string) => {
    results[name] = await showing(send, stage, work).catch((error) => (console.error(name, String(error)), problem));
  };

  const address = addressIn(job.typed);
  if (answer.open_link && address) await step("page", "opening", () => visit(readPage(address, job.means)), "The page could not be opened. Ask them to paste the part that matters.");
  else if (answer.open_link) results.page = "They gave no web address that can be opened.";
  if (answer.look_up) await step("web", "researching", () => visit(research(answer.look_up!, job.means)), "The search did not work.");
  if (answer.recall) {
    if (past) results.earlier_talks = past;
    else await step("earlier_talks", "recalling", () => recall(job.userId, job.conversationId, answer.recall!), "Their earlier talks could not be searched right now.");
  }
  let wanted = [...new Set(answer.originals.map((number) => shared[Math.round(number) - 1]))].filter((item) => item !== undefined);
  if (answer.measure || answer.compare) {
    const all = partsOf(job, answer);
    // They asked, so when no part was picked out it is all of it.
    const parts = all.some((part) => part.measure) ? all : all.map((part) => ({ ...part, measure: true }));
    let measured: Measured[] = [];
    if (answer.measure || (!job.isPrivate && (await insightsOn(job.userId)))) {
      await step("measurements", answer.compare ? "comparing" : "measuring", async () => {
        const found = await measure(job.media, parts, answer.transcript, job.means.until);
        measured = found.measured;
        // With several recordings, every number says which one it is about.
        const several = new Set(measured.map((item) => item.part.media_id)).size > 1;
        const which = (id: string | null) => `attachment ${job.media.findIndex((item) => item.id === id) + 1}`;
        more.numbers = numbersOf(measured.some((item) => item.metric !== "activity_seconds" && item.quality !== "unreliable") ? measured : [], several ? (item) => which(item.part.media_id) : undefined); // Its length alone says nothing.
        if (found.notes.length === 1 && !several) results.notes_heard = notesInWords(found.notes[0].notes);
        else if (found.notes.length > 0) results.notes_heard = Object.fromEntries(found.notes.map(({ media, notes }) => [which(media.id), notesInWords(notes)]));
        if (parts.some((part) => part.measure && !part.media_id) && job.media.filter((item) => item.kind !== "image").length > 1) results.not_measured = "A part was not tied to one recording, so it was not measured.";
        return measured.filter((item) => item.quality !== "unreliable").map(({ label, value, unit, quality, part }) => ({ ...(several ? { attachment: which(part.media_id) } : {}), label, value: Math.round(value * 10) / 10, unit, quality }));
      }, "It could not be measured right now.");
    }
    // Memory is about other talks. This one can always be gone back to, unless it is private and nothing of it is kept.
    if (answer.compare && job.isPrivate) results.compared = PRIVATE;
    else if (answer.compare) {
      await step("compared", "comparing", async () => {
        const { result, numbers, mediaId } = await sinceBefore(job, parts, measured, wanted);
        const found = mediaId && (await earlierOne(job.userId, mediaId, job.conversationId, job.zone));
        if (found) wanted = [found];
        if (numbers.length > 0) more.numbers = numbers;
        else if (!answer.measure) more.numbers = [];
        return result;
      }, "It could not be compared right now.");
    }
  }
  if (wanted.length > 0) {
    await showing(send, "comparing", async () => {
      const { originals, problem } = await bringBack(job, wanted);
      more.originals = originals;
      results.originals = problem ?? "They are attached.";
    });
  } else if (answer.originals.length > 0) results.originals = job.isPrivate ? PRIVATE : GONE;
  if (answer.hear_call && job.sound) {
    more.heard = job.sound.take();
    results.call_sound = more.heard ? "Attached. Listen to it now." : "No clear sound was there to hear. Say so and ask them to play it again.";
  } else if (answer.hear_call) results.call_sound = "There is no sound of the call to hear. Say so and ask them to play it again.";
  if (answer.think) {
    if (Object.keys(results).length === 0) send({ type: "stage", stage: "thinking" });
    results.thinking = "You asked for time to work this out. Take it now.";
  }
  return { ...more, results: Object.keys(results).length > 0 ? results : null };
}

/**
 * The earlier ones themselves, as far as they are still there, fit in one request and today's money covers them. The same money
 * is held back for them as for anything new.
 */
async function bringBack(job: Job, wanted: Earlier[]): Promise<{ originals: Extra["originals"]; problem: string | null }> {
  const some = wanted.slice(0, Math.max(0, MOST_MEDIA - job.media.length));
  if (some.length === 0) return { originals: [], problem: "There is no place left beside what is attached now. Go by the notes and measurements, and say so." };
  if (!(await job.means.purse.room(holdFor([...job.media, ...some.map(surely)])))) return { originals: [], problem: NO_ROOM };
  const originals = (
    await Promise.all(some.map(async ({ id, line, ...item }) => fetchMedia(item).then((media) => [{ ...media, id, line }], (error) => (console.error("original", String(error)), []))))
  ).flat();
  return { originals, problem: originals.length === 0 ? GONE : originals.length < wanted.length ? `${originals.length} of the ${wanted.length} are attached. ${GONE}` : null };
}

/** What goes on the screen. Astra writes the steps, and every number comes from measuring. */
function writtenFor(answer: Answer, numbers: Written["numbers"]): Written | null {
  if (answer.danger) return null;
  const items = (answer.written?.items ?? []).map((item) => speakable(item).slice(0, 240)).filter(Boolean).slice(0, 6);
  if (items.length === 0 && numbers.length === 0) return null;
  return { title: items.length > 0 ? text(answer.written!.title, 80) : null, items, numbers };
}

type Notes = NonNullable<Artifacts["notes"]>;
const MOST_NOTES_TOLD = 250;

/** When, which note, how long. An ear alone misses a wrong note that a program can point at. */
const notesInWords = (notes: Notes) =>
  notes.slice(0, MOST_NOTES_TOLD).map((note) => `${(note.startMs / 1000).toFixed(1)}s ${noteName(note.midi)}${note.cents ? ` ${note.cents > 0 ? "+" : ""}${note.cents}` : ""} ${((note.endMs - note.startMs) / 1000).toFixed(1)}s`).join(", ");

/**
 * Measures the recordings that the parts to be measured belong to, each by itself. A part that names no recording is measured only
 * when there is just one, so a number is never about a recording it did not come from.
 */
async function measure(media: MediaRow[], parts: Part[], transcript: string, until: AbortSignal): Promise<{ measured: Measured[]; notes: { media: MediaRow; notes: Notes }[] }> {
  const timed = media.filter((each) => each.kind !== "image");
  const wanted = timed.filter((item) => parts.some((part) => part.measure && part.media_id === item.id));
  const found = await Promise.all(
    wanted.map(async (item) => {
      const mine = parts.filter((part) => part.media_id === item.id);
      const asked = {
        path: item.path,
        type: item.type,
        kind: item.kind,
        // With two recordings, nobody can tell which words belong to which.
        transcript: timed.length === 1 ? transcript : "",
        segments: mine.map((part) => ({ kind: part.kind, startMs: part.start_ms, endMs: part.end_ms, measure: part.measure })),
      };
      const response = await askWorker("/measure", asked, within(until, MEASURING));
      if (!response.ok) throw new Error(`worker ${response.status}`);
      const { measurements, notes = [] } = (await response.json()) as { measurements: (Measurement & { segment: number })[]; notes?: Notes };
      return { measured: measurements.map(({ segment, ...found }): Measured => ({ ...found, part: mine[segment] })), notes: { media: item, notes } };
    }),
  );
  return { measured: found.flatMap((item) => item.measured), notes: found.map((item) => item.notes).filter((item) => item.notes.length > 0) };
}

/** A recording of a message that will not be kept. */
export async function dropMedia(job: { userId: string; media: { id: string; path: string; again?: boolean }[] }): Promise<void> {
  const media = job.media.filter((item) => !item.again);
  if (media.length === 0) return;
  await removeFiles(media.map((item) => item.path));
  must(await db().from("media_assets").delete().eq("user_id", job.userId).in("id", media.map((item) => item.id)).select("id"));
}
