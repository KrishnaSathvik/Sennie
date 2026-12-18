import "server-only";
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { Creation } from "@/lib/blocks";
import { holdFor, LIVE_AHEAD, LIVE_LEAST, LIVE_SECOND, OverLimit, WATCH_MOST, watchCost, type Purse, type Spent } from "@/lib/budget";
import { RECENT } from "@/lib/context";
import { localMoment } from "@/lib/dates";
import { Exchanges, tidy, voiced, type Exchange, type Piece } from "@/lib/exchanges";
import { countryOf, DANGERS, PLAIN_HELP, type Danger } from "@/lib/help";
import { appNow, type Settings } from "@/lib/server/app-now";
import type { Attachment, Background } from "@/lib/server/astra";
import { gatherBackground } from "@/lib/server/background";
import { db, must } from "@/lib/server/db";
import { roomToMake } from "@/lib/server/make";
import { MODELS, UNCACHED } from "@/lib/server/models";
import { livePrompt, WATCH } from "@/lib/server/prompts/live";
import { runTurn } from "@/lib/server/run-turn";
import { openai, openaiCall } from "@/lib/server/services";
import { findTurn } from "@/lib/server/turns";
import type { CallEvent, Turn, TurnEvent, VoiceId } from "@/lib/types";

// A live call. The browser talks with the voice model directly. This side has a line of its own into the same call: it reads
// along, has Astra answer what the voice hands over, watches for danger, saves what was said, pays, and hangs up.
const MODEL = MODELS.live;
const WATCHER = MODELS.watcher;
const VOICES: Record<VoiceId, string> = { calm: "marin", playful: "coral", neutral: "cedar" };

const SECOND = 1000;
/** One request may last 300 seconds. After the first of these the call moves to a new one at a quiet moment, at the second in any case. */
const MOVES = { soft: 225 * SECOND, hard: 268 * SECOND };
/** How long the next request has to turn up before the call is ended. Nobody would be watching it otherwise. */
const MOVING = 12 * SECOND;
/** Nobody has said anything for this long: the call costs money either way. */
const SILENCE = 90 * SECOND;
/** Time to say goodbye once today's money is used up. */
const GOODBYE = 9 * SECOND;
/** The words of a sentence arrive a little after it was said. */
const SETTLE = 450;
const ANSWER_PATIENCE = 120 * SECOND;

/** The sound the line reflects: mono 16-bit little-endian PCM at 24 kHz, whatever the browser sent. */
const RATE = 24_000;
const BYTES_PER_SECOND = RATE * 2;
/** Enough for a sound they play and then ask about. */
const HEARD_MOST = 30;
/** Less than this is not worth listening to. */
const HEARD_LEAST = 1;
/** Their microphone can still carry the end of Sennie's voice for a moment after it stops. */
const ECHO = 400;
/** Root mean square of 16-bit samples. Below it is a quiet room: about -54 dBFS. */
const QUIET = 65;
/** A microphone switched off with mute sends silence that is all but zero. A real one never is that quiet. */
const OFF = 1;
/** After moving to the next request, OpenAI first plays back this much of what came before. */
const REPLAYED = 3 * SECOND;

/** How loud a stretch of sound is. */
function loudness(pcm: Buffer): number {
  let sum = 0;
  const samples = Math.floor(pcm.length / 2);
  for (let at = 0; at < samples * 2; at += 2) sum += pcm.readInt16LE(at) ** 2;
  return samples > 0 ? Math.sqrt(sum / samples) : 0;
}

/** Raw sound as a WAV file, the way Astra takes it. */
function wav(pcm: Buffer): Buffer {
  const head = Buffer.alloc(44);
  head.write("RIFF", 0);
  head.writeUInt32LE(36 + pcm.length, 4);
  head.write("WAVEfmt ", 8);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20); // PCM
  head.writeUInt16LE(1, 22); // mono
  head.writeUInt32LE(RATE, 24);
  head.writeUInt32LE(BYTES_PER_SECOND, 28);
  head.writeUInt16LE(2, 32);
  head.writeUInt16LE(16, 34);
  head.write("data", 36);
  head.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([head, pcm]);
}

/**
 * The last half-minute of their microphone, so that Astra can hear what they played and not only read what was said. Only in
 * memory, never kept, and without the moments Sennie was speaking or they had muted. It goes to Astra only when Astra asks to
 * hear it, and what was handed over once is not handed over again.
 */
class Recent {
  /** `after` is set on the first one after a break: Sennie spoke, or they had muted. */
  private chunks: { pcm: Buffer; loud: number; after: boolean }[] = [];
  private bytes = 0;
  private broken = false;
  /** Something was left out here. */
  pause() {
    this.broken = this.chunks.length > 0;
  }
  /** Takes how loud it is, measured once already. */
  add(pcm: Buffer, loud: number) {
    if (loud < OFF) return this.pause(); // Muted.
    this.chunks.push({ pcm, loud, after: this.broken });
    this.broken = false;
    this.bytes += pcm.length;
    while (this.bytes - this.chunks[0].pcm.length >= HEARD_MOST * BYTES_PER_SECOND) this.bytes -= this.chunks.shift()!.pcm.length;
  }
  /** The sound itself, or null when it is too short or all too quiet to be worth anything. */
  private sound(): Buffer | null {
    const pcm = Buffer.concat(this.chunks.map((chunk) => chunk.pcm)).subarray(-HEARD_MOST * BYTES_PER_SECOND);
    const loudest = Math.max(0, ...this.chunks.map((chunk) => chunk.loud));
    return pcm.length / BYTES_PER_SECOND < HEARD_LEAST || loudest < QUIET ? null : pcm;
  }
  /** How many seconds could be heard now, or 0. Nothing is used up. */
  seconds(): number {
    return (this.sound()?.length ?? 0) / BYTES_PER_SECOND;
  }
  /** What there is, as a recording, and it is used up. */
  take(): Attachment | null {
    const pcm = this.sound();
    // Where the breaks fall, in seconds into what is kept.
    const cut = this.bytes - (pcm?.length ?? 0);
    const breaks: number[] = [];
    for (let at = 0, index = 0; index < this.chunks.length; at += this.chunks[index++].pcm.length) {
      if (this.chunks[index].after && at > cut) breaks.push((at - cut) / BYTES_PER_SECOND);
    }
    this.chunks = [];
    this.bytes = 0;
    this.broken = false;
    if (!pcm) return null;
    const parts = breaks.length > 0 ? ` It is in parts: it breaks at ${breaks.map((at) => at.toFixed(1)).join(", ")} seconds, where you spoke or they muted, and those moments are left out.` : "";
    return {
      kind: "audio",
      type: "audio/wav",
      seconds: pcm.length / BYTES_PER_SECOND,
      bytes: wav(pcm),
      heard: `The call's sound from just before they asked, up to the last half-minute: their microphone only, newest at the end.${parts} Answer about the sound they mean, which is most likely the latest one. An older sound in it never stands in for one you cannot hear`,
    };
  }
  /** What has not been handed over yet, sealed for the next request, which alone can open it. Null when there is nothing in it. */
  seal(claim: string): string | null {
    const pcm = this.sound();
    if (!pcm) return null;
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", soundKey(), iv).setAAD(Buffer.from(claim));
    const sealed = Buffer.concat([cipher.update(pcm), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), sealed]).toString("base64url");
  }
  /** Goes on from what the request before had not handed over. Anything that does not open is left out. */
  open(sealed: string, claim: string) {
    try {
      const all = Buffer.from(sealed, "base64url");
      const decipher = createDecipheriv("aes-256-gcm", soundKey(), all.subarray(0, 12)).setAAD(Buffer.from(claim));
      decipher.setAuthTag(all.subarray(12, 28));
      const pcm = Buffer.concat([decipher.update(all.subarray(28)), decipher.final()]);
      for (let at = 0; at < pcm.length; at += BYTES_PER_SECOND / 10) {
        const part = pcm.subarray(at, at + BYTES_PER_SECOND / 10);
        this.add(part, loudness(part));
      }
    } catch (error) {
      console.error("call sound", String(error));
    }
  }
}
/** Sound passes through the browser between two requests, so it is sealed, not only signed. */
const soundKey = () => createHash("sha256").update(`call sound ${process.env.SUPABASE_SECRET_KEY}`).digest();

export type Talk = {
  /** The whole call, over all its stretches, and when its line was opened. */
  call: { id: string; began: number };
  /** The claim that pays for this stretch of the call. */
  id: string;
  userId: string;
  settings: Settings;
  network: string;
  conversationId: string;
  isPrivate: boolean;
  memoryOn: boolean;
  zone: string;
  purse: Purse;
  /** What a private call brings along, because nothing of it is kept here. */
  earlier: Exchange[];
  before: Exchange[];
  made: Creation[];
};

/** Where a call is when it moves to the next request. Signed, so that nobody can take over a call that is not theirs. */
const passSchema = z.object({ session: z.string(), user: z.string(), conversation: z.string(), private: z.boolean(), claim: z.uuid(), seconds: z.number(), you: z.number(), lilt: z.number(), danger: z.boolean(), until: z.number(),
  call: z.object({ id: z.uuid(), began: z.number() }),
  /** What came in while the call was moving: the next request begins with it. */
  tail: z.array(z.object({ who: z.enum(["you", "lilt"]), text: z.string(), start: z.number(), end: z.number() })),
  asked: z.string().nullable(),
  /** Handed over and seen to. These can come again on a new line. */
  seen: z.array(z.string()),
  /** When the request before stopped taking in sound. What OpenAI plays back from before that, it already has. */
  at: z.number().default(0) });
export type Pass = z.infer<typeof passSchema>;

const sign = (text: string) => createHmac("sha256", process.env.SUPABASE_SECRET_KEY!).update(`call ${text}`).digest();
export function writePass(pass: Pass): string {
  const text = Buffer.from(JSON.stringify(pass)).toString("base64url");
  return `${text}.${sign(text).toString("base64url")}`;
}
export function readPass(given: string, userId: string): Pass | null {
  const [text, mark = ""] = given.split(".");
  const real = sign(text);
  const shown = Buffer.from(mark, "base64url");
  if (shown.length !== real.length || !timingSafeEqual(shown, real)) return null;
  const pass = passSchema.parse(JSON.parse(Buffer.from(text, "base64url").toString()));
  return pass.user === userId && pass.until > Date.now() ? pass : null;
}

const gather = (talk: Talk, words: string) =>
  gatherBackground(talk.userId, talk.conversationId, words, talk.zone, talk.isPrivate ? talk.earlier.slice(-RECENT) : null, talk.memoryOn, talk.made, talk.isPrivate ? talk.before : undefined);

const nowIn = ({ settings, userId, isPrivate, zone }: Talk) => appNow(settings, { userId, isPrivate, message: null, zone, held: LIVE_AHEAD * LIVE_SECOND });

const MOST_KNOWN = 10_000;
const MOST_SAID = 700;
/** What the voice knows when the call begins: the same as Astra, but short, because it carries it through the whole call. */
function openingOf(background: Background): object[] {
  const part = (title: string, lines: string[]) => lines.length > 0 && `${title}:\n- ${lines.join("\n- ")}`;
  const told = background.before.map(({ you, lilt }) => `Them: ${you}\nYou: ${lilt}`).join("\n");
  const known = [
    `It is ${background.when} for them.`,
    background.now,
    background.help,
    part("What you remember about them", background.memories),
    part("Goals they set", background.goals),
    part("Lately", background.sessions.slice(0, 4)),
    told && `From further back in this talk:\n${told}`,
    background.shown.length > 0 && `On their screen, made by you:\n${background.shown.join("\n")}`,
    background.earlier.length > 0 ? "The talk so far follows. Go on from it, and do not greet them as if it were new." : "The talk starts now. Let them begin, with words or with any other sound.",
  ];
  const message = (role: string, text: string) => ({ type: "message", role, content: [{ type: role === "assistant" ? "output_text" : "input_text", text }] });
  return [
    message("developer", known.filter(Boolean).join("\n\n").slice(0, MOST_KNOWN)),
    ...background.earlier.flatMap(({ you, lilt }) => [you && message("user", you.slice(0, MOST_SAID)), lilt && message("assistant", lilt.slice(0, MOST_SAID))].filter((item) => item !== "")),
  ];
}

/** Opens a call and gives back what the browser needs to connect to it. From here on it costs money. */
export async function openCall(talk: Talk, voice: VoiceId, offer: string): Promise<{ session: string; answer: string }> {
  const [known, now] = await Promise.all([gather(talk, ""), nowIn(talk)]);
  const background = { ...known, now };
  const response = await openai(
    "live/sessions",
    {
      session: {
        model: MODEL,
        instructions: livePrompt(voice),
        input: openingOf(background),
        audio: { output: { voice: VOICES[voice] } },
        delegation: { type: "client" },
        store: false,
        // The browser shows what is said. Everything else is up to this side.
        client: {
          data_channel: {
            allowed_client_events: ["session.close"],
            allowed_server_events: ["session.started", "session.closed", "session.input_transcript.delta", "session.output_transcript.delta"].map((type) => ({ type })),
          },
        },
      },
      transport: { type: "webrtc", sdp: offer },
    },
    { signal: AbortSignal.timeout(20 * SECOND) },
  );
  const { session, transport } = (await response.json()) as { session: { id: string }; transport: { sdp: string } };
  return { session: session.id, answer: transport.sdp };
}

type LiveEvent = {
  type: string;
  delta?: string;
  start_ms?: number;
  end_ms?: number;
  delegation?: { id: string };
  /** Reflected sound: base64 mono PCM16LE at 24 kHz. Theirs comes as `audio` in session.input_audio.append, Sennie's as `delta`. */
  audio?: string;
  usage?: { seconds: number };
  reason?: string;
  error?: { code?: string | null; message?: string };
};
type Send = (event: CallEvent) => void;

const watchSchema = z.object({ danger: z.enum(DANGERS).nullable(), sensitive: z.boolean(), country: z.string().nullable() });
type Watched = z.infer<typeof watchSchema>;

/** Asks the small model whether what they said points to danger, or is something painful. Null when it could not say. */
async function watch(said: string, before: string, purse: Purse): Promise<Watched | null> {
  const { $schema: _, ...schema } = z.toJSONSchema(watchSchema);
  const text = `${before ? `Just before:\n${before}\n\n` : ""}They said now: ${said}`;
  const once = () =>
    purse.pay(WATCHER, Math.ceil(watchCost((WATCH.length + text.length + 800) / 2, WATCH_MOST)), async (report) => {
      const response = await openai(
        "responses",
        { model: WATCHER, store: false, reasoning: { effort: "low" }, max_output_tokens: WATCH_MOST, prompt_cache_options: UNCACHED, instructions: WATCH, input: [{ role: "user", content: [{ type: "input_text", text }] }], text: { format: { type: "json_schema", name: "watch", strict: true, schema } } },
        { signal: AbortSignal.timeout(8 * SECOND) },
      );
      const { output = [], usage } = (await response.json()) as { output?: { type: string; content?: { text?: string }[] }[]; usage?: { input_tokens: number; output_tokens: number } };
      if (usage) report({ service: WATCHER, input: usage.input_tokens, output: usage.output_tokens, microUsd: watchCost(usage.input_tokens, usage.output_tokens) });
      return watchSchema.parse(JSON.parse(output.find((item) => item.type === "message")?.content?.[0]?.text ?? ""));
    });
  return once()
    .catch(once)
    .catch((error) => (console.error("watch", String(error)), null));
}

/** Seconds since the line was opened. Not what is paid for: that has a least of its own. */
const connected = (talk: Talk) => Math.max(0, (Date.now() - talk.call.began) / SECOND);

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Looks after one call until it ends, or until it moves on to the next request. `left` fires when the browser is gone.
 * Throws only when the line into the call could not be opened; then the call is not running or ends by itself.
 */
export async function followCall(talk: Talk, session: string, from: Pass | null, sealed: string | null, send: Send, left: AbortSignal): Promise<{ why: "again"; pass: Pass; /** What was heard and not handed over yet, for the next request. */ sound: string | null; /** Settled once the next request has taken over, or the call was ended. */ moved: Promise<void> } | { why: Extract<CallEvent, { type: "over" }>["why"]; seconds: number }> {
  const { purse } = talk;
  const began = Date.now();
  const line = openaiCall(session);
  const tell = (event: object) => line.readyState === WebSocket.OPEN && line.send(JSON.stringify({ event_id: crypto.randomUUID(), ...event }));
  const instruct = (content: string) => tell({ type: "session.instructions.append", delegation_id: null, content });
  const verbatim = (words: string) => instruct(`Read the following exactly, without an introduction or explanation: <say>${words}</say>`);

  // Time. The same entry grows as the call goes on.
  const base = from?.seconds ?? 0;
  const time: Spent = { service: MODEL, input: 0, output: 0, microUsd: 0 };
  purse.spent.push(time);
  let reported = base;
  const count = () => {
    time.output = Math.ceil(Math.max(reported - base, (Date.now() - began) / SECOND, from ? 0 : LIVE_LEAST));
    time.microUsd = time.output * LIVE_SECOND;
  };
  count();

  // What was said. Saved one after the other, so that messages keep their order also when one waits for Astra.
  let saves: Promise<unknown> = Promise.resolve();
  const inOrder = (work: () => Promise<unknown>) => (saves = saves.then(work).catch((error) => console.error("call", String(error))));
  let heard = Date.now(); // Either of them.
  let spoke = 0; // Only them.
  let dangerous = from?.danger ?? false;
  /** The message being said now is Astra's to answer and to save. */
  let taken = false;
  /** What of it Astra was given. Null until it was. */
  let given: string | null = null;
  let working = 0;
  /** The call ended by itself, perhaps in the middle of an answer. */
  let cut = false;
  let checked: { words: string; result: Promise<Watched | null> } | null = null;
  const talked = [...talk.earlier];
  const keep = (done: Exchange) => {
    talked.push(done);
    talk.earlier = talked.slice(-RECENT);
  };

  const tail: Piece[] = [];
  let asked: string | null = null;
  const sound = new Recent();
  if (from && sealed) sound.open(sealed, from.claim);
  /** Sennie is heard until then, as far as this side can tell. */
  let liltUntil = 0;
  /** What OpenAI plays back on a new line that the request before already took in. */
  let replayed = 0;
  const handed = new Set(from?.seen);
  /** The newest thing handed over. An answer to an older one may come after they have moved on. */
  let newest: string | null = from?.asked ?? null;

  const exchanges = new Exchanges((done) => {
    const mine = taken;
    const seen = checked;
    const unanswered = cut;
    taken = false;
    given = null;
    checked = null;
    if (mine || !done.you) return; // Sennie alone saying something is no message.
    void inOrder(async () => {
      const result = await (seen?.words === done.you ? seen.result : check(done.you));
      // The voice is gone, and nobody in danger is left with half a sentence.
      if (result?.danger && unanswered) return workOut(done.you, null, result.danger, done.lilt);
      const turn = await saveSaid(talk, done, result, dangerous);
      keep(done);
      if (turn) send({ type: "saved", turn });
    });
  }, from ?? undefined);

  const check = (words: string) => {
    const before = talked.slice(-2).map(({ you, lilt }) => `Them: ${you}\nAI: ${lilt}`).join("\n").slice(-1500);
    const result = watch(words, before, purse);
    checked = { words, result };
    void result.then((seen) => {
      if (!seen?.danger) return;
      // Also when they have gone on talking meanwhile. The numbers come first, then Astra's careful answer.
      warn(seen.danger, seen.country ?? countryOf(talk.zone));
      if (taken || !tidy(exchanges.now.you)) return; // Being answered, or the call is over and it is seen to while saving.
      instruct("They may be in danger. Stop what you were saying. Be calm and warm, say only that you are here and listening, and wait: what to say next is coming in a moment.");
      answer(null, seen.danger);
    });
    return result;
  };

  const warn = (danger: Danger, country: string | null) => {
    dangerous = true;
    send({ type: "help", danger, country });
  };

  /** Has Astra answer this, gives it to the voice to say, and saves it. */
  const workOut = async (said: string, delegation: string | null, known: Danger | null, voice: string) => {
    const words = said || "(Go on with what was said last.)";
    let careful = known;
    let spoken = false;
    const pass = (event: TurnEvent) => {
      if (event.type === "stage") send({ type: "working", stage: event.stage });
      else if (event.type === "help") warn((careful = event.danger), event.country);
      else if (event.type === "text") {
        spoken = true;
        if (careful) verbatim(event.text);
        // Something newer was handed over meanwhile: this answer must not pass for the answer to that.
        else if (delegation && newest && newest !== delegation) tell({ type: "session.thinking.append", delegation_id: delegation, content: `The answer to something they asked before their latest question, which may no longer matter. Bring it up only if it still fits: ${event.text}`.slice(0, 1600) });
        else tell({ type: "session.commentary.append", delegation_id: delegation, content: event.text.slice(0, 1600) });
      } else if (event.type === "saved") {
        keep({ you: words, lilt: event.turn.reply });
        if (event.turn.danger) dangerous = true;
        if (event.turn.making && !careful) instruct("What you said is coming appears on their screen by itself in a moment. You do not see it. Do not read it out or make up what is in it. Wait for them.");
        send({ type: "saved", turn: event.turn });
      }
    };
    const { day, hour } = localMoment(talk.zone);
    try {
      await runTurn(
        {
          id: crypto.randomUUID(),
          userId: talk.userId,
          conversationId: talk.conversationId,
          typed: words.slice(0, 4000),
          media: [],
          sound: { seconds: sound.seconds(), take: () => sound.take() },
          day,
          hour,
          country: countryOf(talk.zone),
          voice: null,
          memoryOn: talk.memoryOn,
          isPrivate: talk.isPrivate,
          zone: talk.zone,
          practice: null,
          call: { claim: talk.id, id: talk.call.id, seconds: () => connected(talk) },
          means: { purse, until: AbortSignal.timeout(ANSWER_PATIENCE) },
          background: async () => {
            const [known, room, now] = await Promise.all([gather(talk, words), roomToMake(talk.userId, talk.network, holdFor([])), nowIn(talk)]);
            return { ...known, live: true, full: !room, now };
          },
        },
        pass,
      );
    } catch (error) {
      console.error("call answer", String(error));
      if (careful && !spoken) verbatim(PLAIN_HELP[careful]);
      else if (!spoken) tell({ type: "session.commentary.append", delegation_id: delegation, content: error instanceof OverLimit ? "Looking things up and making things has used up today's limit. Only talking like this still works for a little while. Say so briefly." : "That did not work just now. Say so in a few words and offer to try again." });
      // What they said is kept all the same, with what was said to it.
      const done = { you: said, lilt: careful ? PLAIN_HELP[careful] : tidy(voiced(voice)) };
      if (done.you) {
        const turn = await saveSaid(talk, done, careful ? { danger: careful, sensitive: true, country: null } : null, dangerous);
        keep(done);
        if (turn) send({ type: "saved", turn });
      }
    }
  };

  /** Has Astra answer what they said last. One at a time: the next one waits and then knows this answer. */
  const answer = (delegation: string | null, known: Danger | null = null) => {
    const more = given !== null && tidy(exchanges.now.you) !== given;
    if (taken && !more) return void (delegation && tell({ type: "session.thinking.append", delegation_id: delegation, content: "This is already being worked on." }));
    const before = more ? given! : "";
    taken = true;
    given = null;
    working++;
    send({ type: "working", stage: "thinking" });
    const current = exchanges.now;
    void inOrder(async () => {
      for (let tries = 0; tries < 4 && Date.now() - spoke < SETTLE; tries++) await wait(SETTLE / 2);
      const all = tidy(current.you);
      if (current === exchanges.now) given = all;
      try {
        await workOut(tidy(all.slice(before.length)), delegation, known, current.lilt);
      } finally {
        if (--working === 0) send({ type: "working", stage: null });
      }
    });
  };

  return new Promise((resolve, reject) => {
    let why: Extract<CallEvent, { type: "over" }>["why"] = "ended";
    let state: "opening" | "on" | "moving" | "ending" | "done" = "opening";
    let room = Date.now(); // Asked for more money last.
    let stopped = 0; // Sound stopped being taken in, to move on.
    const opening = setTimeout(() => state === "opening" && finish(new Error("no line into the call")), 10 * SECOND);

    const finish = (error?: Error) => {
      if (state === "done") return;
      state = "done";
      clearInterval(clock);
      clearTimeout(opening);
      left.removeEventListener("abort", gone);
      count();
      const lasted = connected(talk); // Not the time it takes to write everything down.
      if (line.readyState <= WebSocket.OPEN) line.close();
      tail.splice(0).forEach((piece) => exchanges.add(piece));
      exchanges.finish();
      // What is still being worked out is finished and kept: they asked for it.
      void settled().then(() => writeLength(talk, lasted)).then(() => (error ? reject(error) : resolve({ why, seconds: base + time.output })));
    };
    const settled = async () => {
      for (let seen; seen !== saves; ) await (seen = saves);
    };
    const end = (reason: typeof why) => {
      if (state === "ending" || state === "done") return;
      state = "ending";
      why = reason;
      tell({ type: "session.close" });
      setTimeout(() => finish(), 8 * SECOND); // When nothing comes back.
    };
    const gone = () => end("ended");

    const move = async () => {
      if (state !== "on") return;
      state = "moving";
      stopped = Date.now();
      clearInterval(clock);
      left.removeEventListener("abort", gone);
      exchanges.finish();
      const { you, lilt } = { ...exchanges.last };
      await Promise.race([settled(), wait(15 * SECOND)]); // A request has to end in time, whatever is still going on.
      if ((state as string) !== "moving") return; // It ended meanwhile.
      state = "done";
      count();
      const next: Pass = { session, user: talk.userId, conversation: talk.conversationId, private: talk.isPrivate, claim: crypto.randomUUID(), seconds: Math.max(reported, base + time.output), you, lilt, danger: dangerous, until: Date.now() + 60 * SECOND, call: talk.call, tail, asked, seen: [...handed].slice(-5), at: stopped };
      resolve({ why: "again", pass: next, sound: sound.seal(next.claim), moved: handOver(next.claim) });
    };
    /** Nobody may keep a call that nobody looks after. */
    const handOver = async (claim: string) => {
      for (const until = Date.now() + MOVING; Date.now() < until; await wait(700)) {
        if ((await db().from("turn_claims").select("turn_id").eq("turn_id", claim)).data?.length) return line.close();
      }
      tell({ type: "session.close" });
      await wait(SECOND);
      line.close();
    };

    const hear = (piece: Piece) => {
      heard = Date.now();
      if (piece.who === "you") spoke = heard;
      exchanges.add(piece);
    };
    const asks = (delegation: string) => {
      if (handed.has(delegation)) return;
      handed.add(delegation);
      newest = delegation;
      answer(delegation);
    };

    const clock = setInterval(() => {
      if (state !== "on") return;
      count();
      const now = Date.now();
      const quietFor = now - heard;
      // Their sentence is over, or long enough to be worth looking at.
      const words = tidy(exchanges.now.you);
      if (words && !taken && quietFor > 700 && checked?.words !== words) void check(words);
      if (working > 0) heard = Math.max(heard, now - SETTLE * 2); // Waiting for an answer is not silence.
      else if (quietFor > SILENCE) return end("quiet");
      if (now - began > MOVES.hard || (now - began > MOVES.soft && working === 0 && quietFor > 2 * SECOND)) return void move();
      if (now - room > (LIVE_AHEAD * SECOND) / 2) {
        room = now;
        void purse.room(LIVE_AHEAD * LIVE_SECOND).then((enough) => {
          if (enough || state !== "on") return;
          if (working > 0) return void (room -= (LIVE_AHEAD * SECOND) / 2 - 2 * SECOND); // What an answer holds back comes free again, so ask once more soon.
          why = "limit";
          verbatim("I have to stop here. That is all the talking we can do today. You can come back tomorrow.");
          setTimeout(() => end("limit"), GOODBYE);
        });
      }
    }, 250);

    left.addEventListener("abort", gone);
    line.addEventListener("open", () => {
      clearTimeout(opening);
      if (state === "opening") {
        state = "on";
        // The request before took in sound until it stopped. Of what is played back now, that much is already there.
        if (from?.at) replayed = (Math.max(0, REPLAYED - (Date.now() - from.at)) / SECOND) * BYTES_PER_SECOND;
        from?.tail.forEach(hear);
        if (from?.asked) asks(from.asked);
      }
      if (left.aborted) gone();
    });
    line.addEventListener("error", () => state === "opening" && finish(new Error("no line into the call")));
    line.addEventListener("close", () => {
      if (state === "on" || state === "moving") {
        why = "failed";
        cut = true;
      }
      finish();
    });
    line.addEventListener("message", ({ data }) => {
      const text = String(data);
      const event = JSON.parse(text) as LiveEvent;
      // The sound itself comes along too. Theirs is held for a short while for Astra, Sennie's only marks when it is talking.
      if (event.type === "session.output_audio.delta") {
        const seconds = Buffer.byteLength(event.delta ?? "", "base64") / BYTES_PER_SECOND;
        liltUntil = Math.max(liltUntil, Date.now()) + seconds * SECOND;
        return;
      }
      if (event.type === "session.input_audio.append") {
        if (state !== "on" || !event.audio) return;
        let pcm = Buffer.from(event.audio, "base64");
        if (replayed > 0) {
          const already = Math.min(replayed, pcm.length);
          replayed -= already;
          pcm = pcm.subarray(already);
          if (pcm.length === 0) return;
        }
        if (Date.now() < liltUntil + ECHO) return sound.pause();
        const loud = loudness(pcm);
        sound.add(pcm, loud);
        if (loud >= QUIET * 3) heard = Date.now(); // Music, an animal, crying: someone is there even without words.
        return;
      }
      if (event.type === "session.input_transcript.delta" || event.type === "session.output_transcript.delta") {
        const piece: Piece = { who: event.type === "session.input_transcript.delta" ? "you" : "lilt", text: event.delta ?? "", start: event.start_ms ?? 0, end: event.end_ms ?? 0 };
        if (piece.who === "you") liltUntil = Math.min(liltUntil, Date.now()); // They talked over it, so it stopped.
        if (state === "on") hear(piece);
        else if (state === "moving") tail.push(piece);
      } else if (event.type === "session.delegation.created") {
        if (state === "on") asks(event.delegation!.id);
        else if (state === "moving") asked = event.delegation!.id;
      } else if (event.type === "session.usage.updated") reported = Math.max(reported, event.usage?.seconds ?? 0);
      else if (event.type === "session.closed") {
        reported = Math.max(reported, event.usage?.seconds ?? 0);
        if ((state === "on" || state === "moving") && (event.reason === "connection_lost" || event.reason === "content")) {
          why = event.reason === "content" ? "stopped" : "failed";
          cut = true;
        }
        state = state === "done" ? state : "ending";
        finish();
      } else if (event.type === "error") console.error("call", event.error?.code ?? "", event.error?.message ?? "");
    });
  });
}

/** The final length. There is nothing to write it on when nothing was saved, as in every private call. */
async function writeLength(talk: Talk, seconds: number): Promise<void> {
  if (talk.isPrivate) return;
  const { error } = await db().from("calls").update({ seconds }).eq("id", talk.call.id).eq("user_id", talk.userId);
  if (error) console.error("call length", error.message);
}

/** Ends a call that nobody is going to follow. */
export async function hangUp(session: string): Promise<void> {
  const line = openaiCall(session);
  await new Promise<void>((resolve) => {
    line.addEventListener("open", () => line.send(JSON.stringify({ type: "session.close", event_id: crypto.randomUUID() })));
    line.addEventListener("message", ({ data }) => String(data).includes('"session.closed"') && resolve());
    line.addEventListener("close", () => resolve());
    line.addEventListener("error", () => resolve());
    setTimeout(resolve, 6 * SECOND);
  });
  line.close();
}

/** Keeps something the voice answered by itself. It counts as no activity, and names and remembers nothing. */
async function saveSaid(talk: Talk, { you, lilt }: Exchange, seen: Watched | null, dangerous: boolean): Promise<Turn | null> {
  const id = crypto.randomUUID();
  const danger = seen?.danger ?? null;
  const country = danger && (/^[A-Za-z]{2}$/.test(seen?.country ?? "") ? seen!.country!.toUpperCase() : countryOf(talk.zone));
  const transcript = you.slice(0, 8000);
  const reply = lilt.slice(0, 8000);
  if (talk.isPrivate) {
    return { id, conversationId: talk.conversationId, createdAt: new Date().toISOString(), request: "", transcript, reply, written: null, crisis: danger !== null, danger, country, media: [], looked: [], heard: [], activities: [], sources: [], helpful: null, made: [], making: null };
  }
  const { day, hour } = localMoment(talk.zone);
  const turn = {
    id,
    conversation_id: talk.conversationId,
    user_id: talk.userId,
    local_day: day,
    local_hour: hour,
    seconds: 0,
    request_text: "",
    transcript,
    reply,
    delivery: danger ? "soft" : "even",
    crisis: danger !== null,
    danger,
    country,
    // When nobody could say, it is left alone: never brought up again by itself.
    sensitive: seen?.sensitive !== false || dangerous,
  };
  const saved = must(await db().rpc("save_said", { p_call: talk.id, p_talk: talk.call.id, p_seconds: connected(talk), p: { turn, media: [], observations: [], activities: [], topics: [], memories: [], goals: [], research: [] } })) as unknown as boolean;
  return saved ? (await findTurn(id, talk.userId))!.turn : null;
}
