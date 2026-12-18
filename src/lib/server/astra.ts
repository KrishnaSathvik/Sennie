import "server-only";
import { z } from "zod";
import { ACTIVITY_KINDS } from "@/lib/activities";
import { blockSchema } from "@/lib/blocks";
import { astraCost, astraMost, costOf, FILE_MOST, fileCost, MAKE_MOST, PICTURE_MOST, spokenSeconds } from "@/lib/budget";
import { DANGERS } from "@/lib/help";
import { MODELS, UNCACHED } from "@/lib/server/models";
import { FILE_PROMPT, makePrompt } from "@/lib/server/prompts/make";
import type { Earlier } from "@/lib/server/earlier";
import { within, type Means } from "@/lib/server/money";
import { followUpPrompt, listenPrompt } from "@/lib/server/prompts/tasks";
import { openai } from "@/lib/server/services";
import type { MediaKind } from "@/lib/types";

const MODEL = MODELS.astra;
/** One answer at most. The whole request has a deadline of its own, see src/lib/server/money.ts. */
const PATIENCE = 150_000;
type Effort = "low" | "medium";

const seconds = z.number().nullable();
const delivery = z.enum(["soft", "even", "lifted", "clear"]);
const written = z.object({ title: z.string(), items: z.array(z.string()) }).nullable();

// Order matters: it is the order Astra writes in. Danger is settled before anything is shown, looked up or said. Then Sennie speaks, then the rest.
const answerSchema = z.object({
  observations: z.array(
    z.object({ attachment: z.number().nullable(), note: z.string(), start: seconds, end: seconds, uncertainty: z.string().nullable() }),
  ),
  intent: z.string(),
  danger: z.enum(DANGERS).nullable(),
  country: z.string().nullable(),
  sensitive: z.boolean(),
  look_up: z.string().nullable(),
  open_link: z.boolean(),
  recall: z.string().nullable(),
  compare: z.boolean(),
  originals: z.array(z.number()),
  hear_call: z.boolean(),
  measure: z.boolean(),
  think: z.boolean(),
  adjust: z
    .object({ item: z.number(), tempo: seconds, parts: z.array(z.string()).nullable(), bars: z.array(z.number()).nullable(), serves: seconds, again: z.boolean() })
    .nullable(),
  make: z.string().nullable(),
  delivery,
  reply: z.string(),
  written,
  transcript: z.string(),
  activities: z.array(
    z.object({
      attachment: z.number().nullable(),
      kind: z.enum(ACTIVITY_KINDS),
      label: z.string().nullable(),
      title: z.string(),
      language: z.string().nullable(),
      start: seconds,
      end: seconds,
      project: z.string().nullable(),
      piece: z.string().nullable(),
      measure: z.boolean(),
    }),
  ),
  topics: z.array(z.string()),
  memories: z.array(z.object({ kind: z.enum(["person", "ongoing_activity", "preference", "plan", "fact"]), content: z.string(), asked: z.boolean(), replaces: z.number().nullable() })),
  goals: z.array(z.object({ content: z.string(), kind: z.enum(ACTIVITY_KINDS).nullable() })),
});
const followUpSchema = z.object({ make: z.string().nullable(), delivery, reply: z.string(), written });
const makeSchema = z.object({ asked: z.array(z.string()), items: z.array(z.object({ replaces: z.number().nullable(), block: blockSchema })) });

export type Answer = z.infer<typeof answerSchema>;
export type Making = z.infer<typeof makeSchema>;
export type Delivery = z.infer<typeof delivery>;

export type Attachment = {
  kind: MediaKind;
  type: string;
  seconds: number;
  bytes: Buffer;
  /** Shared earlier in this talk. They chose it to be looked at once more. */
  again?: boolean;
  /** Taken from a live call as it went on, and kept nowhere. Says what it is. */
  heard?: string;
};
/** An earlier one that Sennie asked to hear or see again, with which one it is in words. */
export type Original = Attachment & { line: string };

export type Background = {
  when: string;
  memories: string[];
  /** The same notes' ids, in the same order. */
  memoryIds: string[];
  goals: string[];
  names: string[];
  sessions: string[];
  matches: string[];
  earlier: { you: string; lilt: string }[];
  /** A few older messages of this talk that still matter: how it began, what they asked of Sennie, what is about the same thing. */
  before: { you: string; lilt: string }[];
  /** Things Sennie made that are on their screen, one numbered line each. */
  shown: string[];
  /** What they shared earlier whose sound or picture can be fetched again. Sennie has only notes of it until then. */
  shared: Earlier[];
  /** How things are in the app now, already in words. */
  now?: string;
  /** They are talking in a live call, and another voice says the reply to them. */
  live?: boolean;
  /** Seconds of the call's own sound that Astra may ask to hear. */
  callSound?: number;
  /** Today's limits leave nothing for making things. */
  full?: boolean;
  /** Numbers Sennie may say, for where their phone is. */
  help: string;
  /** Something earlier in this talk was about danger, so nothing of it is kept for later. */
  afterDanger: boolean;
};

const block = (title: string, lines: string[]) => lines.length > 0 && `${title}:\n- ${lines.join("\n- ")}`;

const exchanges = (turns: Background["earlier"]) => turns.map((turn) => `Them: ${turn.you}\nYou: ${turn.lilt}`).join("\n");
const earlierTalk = (turns: Background["earlier"], before: Background["before"] = []) =>
  [
    before.length > 0 && `From further back in this talk, picked because it may still matter (shortened, with gaps between):\n${exchanges(before)}`,
    turns.length > 0 && `Earlier in this talk:\n${exchanges(turns)}`,
  ]
    .filter(Boolean)
    .join("\n\n");

const onTheScreen = (shown: string[]) => shown.length > 0 && `On their screen, made by you:\n${shown.join("\n")}`;

/** Offered: the call's last seconds can be heard if Astra asks. Attached: they are in this request. A number is how many seconds. */
const inCall = (live: boolean | undefined, sound: { offered: number } | "attached" | "none" = "none") =>
  live &&
  `They are in a live voice call with Sennie right now. A program wrote down what they said and can mishear, so go by what they most likely meant. ${
    sound === "attached"
      ? "The sound of the call's last seconds is attached: their microphone only, with the voice's own words left out as far as the app could. It can hold what they played or pointed at, their own voice, and room noise. Go by what you really hear in it. If what they mean is not clearly in it, or it is too quiet, short or noisy, say so and ask them to play it again."
      : sound !== "none"
        ? `You have no sound in this request, but the last ${Math.round(sound.offered)} seconds of their microphone can be heard. Set hear_call when the answer rests on a sound: what something they played or pointed at is, or how something they played, sang or said sounded. Until then never say what a sound was or how they sounded.`
        : "You hear no sound of it, so never say how they sounded, and never describe a sound they played. If they want you to listen to something, say you did not get the sound this time and ask them to play it again."
  } The voice in the call tells them your reply.`;

const nothingLeft = (full?: boolean) =>
  full && "Nothing more can be made for their screen today: the daily limit is reached. Leave make null and never say that something is coming. If they want such a thing, say that it has to wait until tomorrow, and help in words now.";

/** One listen. onText gets the JSON so far each time more of it arrives. */
export async function listen(
  typed: string,
  attachments: Attachment[],
  background: Background,
  attempt: string | null,
  onText: (json: string) => void,
  means: Means,
): Promise<Answer> {
  // What is in front of Astra now comes first, then the sound and pictures themselves, and only after them what came before. The
  // past says why they may be sharing something, never what is in it: five bird songs before do not make the sixth one a bird.
  const fresh = attachments.filter((item) => !item.again);
  const now = [
    "THIS MESSAGE",
    background.now,
    inCall(background.live, background.callSound ? { offered: background.callSound } : "none"),
    typed ? `They ${background.live ? "said" : "typed"}: ${typed}` : "They typed nothing. Take it from the attachments.",
    attempt && `They just recorded a try. ${attempt}`,
    ...attachments.map((item, index) => `Attachment ${index + 1}: ${item.kind}${item.seconds ? `, ${item.seconds.toFixed(1)} seconds` : ""}${item.heard ? `. ${item.heard}` : ""}${item.again ? `. Not new: they shared it earlier in this talk and want you to ${item.kind === "audio" ? "listen to" : "look at"} it again now. Answer from it, and leave it out of transcript and activities` : ""}`),
    attachments.length === 0 && "Nothing is attached: there is no sound or picture in this request.",
    fresh.length > 0 &&
      "What is attached is new, and it is the only evidence of what it holds. Make out what is in it from the sound and picture alone, as if you knew nothing of earlier messages, and only then read what follows it. It may be about something quite different from before. When the sound or picture does not settle what it is, say that plainly rather than picking what came up earlier.",
  ];
  const before = [
    "BEFORE THIS MESSAGE. Context only: it tells you who they are and why they may be sharing this, not what is in the attachments. Notes about earlier recordings describe those recordings, not these. Use them to compare only when they ask for that.",
    `It is ${background.when} for them.`,
    background.help,
    background.memories.length > 0 && `What you remember about them, numbered:\n${background.memories.map((note, index) => `${index + 1}. ${note}`).join("\n")}`,
    block("Goals they set", background.goals),
    block("Known names of topics, pieces and projects. Reuse one only when what is attached now is plainly the same thing", background.names),
    block("Lately", background.sessions),
    block("Older talks that may matter", background.matches),
    earlierTalk(background.earlier, background.before),
    onTheScreen(background.shown),
    nothingLeft(background.full),
    background.shared.length > 0 && `They shared these earlier. Here you have only your notes and what was said, not the sound or picture. To hear or see one again yourself, give its number in originals:\n${background.shared.map((item, index) => `${index + 1}: ${item.line}`).join("\n")}`,
  ];
  const { content, cleanUp } = await attached(attachments, means.until);
  const text = (lines: (string | false | null | undefined)[]) => ({ type: "input_text", text: lines.filter(Boolean).join("\n\n") });
  try {
    // Hosted video cannot share a request with our own tools, so what Sennie wants to do first is a set of fields, not tools.
    return await ask("turn", listenPrompt(), [text(now), ...content, text(before)], answerSchema, onText, means, { media: attachments, effort: "low", most: astraMost("listen", spokenSeconds(attachments)) });
  } finally {
    await cleanUp();
  }
}

/** The sound and pictures themselves, as a request carries them. Videos are put at OpenAI first, and removed by `cleanUp`. */
async function attached(items: Attachment[], until: AbortSignal): Promise<{ content: object[]; cleanUp: () => Promise<unknown> }> {
  const uploaded: string[] = [];
  const cleanUp = () => Promise.all(uploaded.map((id) => openai(`files/${id}`, null, { method: "DELETE" }).catch((error) => console.error("file", String(error)))));
  const content: object[] = [];
  try {
    for (const item of items) {
      const inline = () => `data:${item.type};base64,${item.bytes.toString("base64")}`;
      if (item.kind === "audio") content.push({ type: "input_audio", audio_url: inline() });
      else if (item.kind === "image") content.push(photo(inline()));
      else {
        const id = await upload(item, until);
        uploaded.push(id);
        content.push({ type: "input_video_reference", execution: "server", file_id: id });
      }
    }
  } catch (error) {
    await cleanUp();
    throw error;
  }
  return { content, cleanUp };
}

/** What is really in the request, said by the same code that puts it there, so that it cannot be otherwise. */
const inThisRequest = (now: Attachment[], sent: Attachment[], originals: Original[]) =>
  originals.length > 0 || sent.length > 0
    ? [
        "Attached to this request, in this order, for you to hear or see yourself. Your notes number them as in the message:",
        ...sent.map((item, index) => `${index + 1}. Attachment ${now.indexOf(item) + 1} of the message: ${item.kind}, what they ${item.again ? "chose to show you again" : "just shared"}.`),
        ...originals.map((item, index) => `${sent.length + index + 1}. ${item.heard ? item.line : `The earlier one, ${item.line}`}.`),
        "Nothing else is here as sound or picture. Of anything else you have only notes and measurements, and your notes are not hearing it again.",
      ].join("\n")
    : "No sound or picture is attached to this request. Of what they just shared you have your own notes. Of anything earlier you have only the notes and measurements in the results, so you cannot say that you heard or saw the two side by side.";

export async function replyWith(
  typed: string,
  answer: Answer,
  results: object,
  background: Background,
  onText: (json: string) => void,
  means: Means,
  /**
   * What they just shared, and the earlier ones to set beside it. Both go along when there are earlier ones. `again` sends what
   * they just recorded along by itself, for when the answer has to set numbers beside what is heard.
   */
  { now, originals, again = false }: { now: Attachment[]; originals: Original[]; again?: boolean } = { now: [], originals: [] },
): Promise<z.infer<typeof followUpSchema>> {
  // Astra itself says when something needs thought. Several results at once do too.
  const long = answer.think || Object.keys(results).length > 1;
  const { observations, intent, transcript, activities, look_up, recall, adjust, make, danger, sensitive } = answer;
  // What they just shared goes along beside earlier ones, or by itself when asked for: only their own new recordings, not photos or video.
  const sent = originals.length > 0 ? now : again ? now.filter((item) => item.kind === "audio" && !item.again && !item.heard) : [];
  const asked = { open_link: answer.open_link, compare: answer.compare, originals: answer.originals, measure: answer.measure };
  const text = [
    background.now,
    background.help,
    block("What you remember about them", background.memories),
    earlierTalk(background.earlier.slice(-3), background.before),
    onTheScreen(background.shown),
    nothingLeft(background.full),
    inCall(background.live, originals.some((item) => item.heard) ? "attached" : "none"),
    `They ${background.live ? "said" : "typed"}: ${typed || "(nothing)"}`,
    `Your notes of this message, made from what is attached to it (earlier talk above is context, not evidence of what it holds): ${JSON.stringify({ observations, intent, danger, sensitive, transcript, activities, look_up, recall, adjust, make, ...asked })}`,
    inThisRequest(now, sent, originals),
    `Results: ${JSON.stringify(results)}`,
  ];
  const media = [...sent, ...originals];
  const { content, cleanUp } = await attached(media, means.until);
  return ask("reply", followUpPrompt(), [{ type: "input_text", text: text.filter(Boolean).join("\n\n") }, ...content], followUpSchema, onText, means, {
    media,
    effort: long ? "medium" : "low",
    most: astraMost(long ? "long reply" : "reply"),
    // In danger nobody should wait long: after this, plain words written beforehand are spoken.
    patience: danger ? 20_000 : undefined,
  }).finally(cleanUp);
}

/** Writes the things for the screen. `known` is everything it may use, already in words. */
export function make(known: (string | false | null | undefined)[], photos: Attachment[], means: Means): Promise<Making> {
  const content = [{ type: "input_text", text: known.filter(Boolean).join("\n\n") }, ...photos.map((item) => photo(`data:${item.type};base64,${item.bytes.toString("base64")}`))];
  // A two-handed piece is several hundred notes, and it has to think first.
  return ask("make", makePrompt(), content, makeSchema, () => {}, means, { media: photos, effort: "medium", most: MAKE_MOST });
}

/** One picture from words, as PNG. */
export function draw(describe: string, { purse, until }: Means): Promise<Buffer> {
  const model = MODELS.picture;
  return purse.pay(model, PICTURE_MOST, async (report) => {
    const response = await openai("images/generations", { model, prompt: describe, size: "1024x1024", quality: "medium", n: 1 }, { signal: within(until, 120_000) });
    const { data, usage } = (await response.json()) as { data?: { b64_json?: string }[]; usage?: { input_tokens: number; output_tokens: number } };
    // $5 and $30 per million tokens.
    if (usage) report({ service: model, input: usage.input_tokens, output: usage.output_tokens, microUsd: usage.input_tokens * 5 + usage.output_tokens * 30 });
    if (!data?.[0]?.b64_json) throw new Error("no picture came back");
    return Buffer.from(data[0].b64_json, "base64");
  });
}

/** One file, made by code that runs at OpenAI and never here. */
export async function makeFile(name: string, task: string, { purse, until }: Means): Promise<Buffer> {
  type Cited = { type: string; container_id?: string; file_id?: string; filename?: string };
  type Filed = { output?: { type: string; content?: { annotations?: Cited[] }[] }[]; usage?: Parameters<typeof astraCost>[0] };
  const text = `Name: ${name}\n\nTask: ${task}`;
  const service = `${MODEL} with a container`;
  const answer = await purse.pay(service, fileCost(Buffer.byteLength(FILE_PROMPT + text)), async (report) => {
    const response = await openai(
      "responses",
      {
        model: MODEL,
        store: false,
        reasoning: { effort: "low" },
        max_output_tokens: FILE_MOST.tokens,
        prompt_cache_options: UNCACHED,
        instructions: FILE_PROMPT,
        tools: [{ type: "code_interpreter", container: { type: "auto", memory_limit: "1g" } }],
        tool_choice: "required",
        input: [{ role: "user", content: [{ type: "input_text", text }] }],
      },
      { signal: within(until, PATIENCE) },
    );
    const filed = (await response.json()) as Filed;
    if (filed.usage) report({ service, input: filed.usage.input_tokens, output: filed.usage.output_tokens, microUsd: astraCost(filed.usage) + FILE_MOST.container });
    return filed;
  });
  const cited = (answer.output ?? []).flatMap((item) => item.content ?? []).flatMap((part) => part.annotations ?? []).filter((item) => item.type === "container_file_citation");
  const ending = name.split(".")[1];
  const found = cited.find((item) => item.filename === name) ?? cited.find((item) => item.filename?.toLowerCase().endsWith(`.${ending}`));
  if (!found) throw new Error("no file came back");
  const file = await openai(`containers/${found.container_id}/files/${found.file_id}/content`, null, { method: "GET", signal: within(until, 60_000) });
  return Buffer.from(await file.arrayBuffer());
}

// Detail is named so that a photo has a known most. Left out, one large photo may be ten times as much.
const photo = (image_url: string) => ({ type: "input_image", image_url, detail: "high" });

async function upload(item: Attachment, until: AbortSignal): Promise<string> {
  const form = new FormData();
  form.set("purpose", "user_data");
  form.set("expires_after[anchor]", "created_at");
  form.set("expires_after[seconds]", "3600"); // Deleted right after use. This is for when that fails.
  form.set("file", new Blob([new Uint8Array(item.bytes)], { type: item.type }), item.type === "video/webm" ? "video.webm" : item.type === "video/quicktime" ? "video.mov" : "video.mp4");
  const response = await openai("files", form, { signal: within(until, 60_000) });
  return ((await response.json()) as { id: string }).id;
}

// What never changes goes first, in a message of its own, and is the only thing OpenAI's cache keeps for the next request, whoever
// that is from. As `instructions` it would come after everything else and be paid in full each time. What people say, send or have
// saved comes after the mark, so it is never written to the cache. Nothing that changes may go into `instructions` here.
const fixed = (instructions: string) => ({ role: "developer", content: [{ type: "input_text", text: instructions, prompt_cache_breakpoint: { mode: "explicit" } }] });
const CACHE = { mode: "explicit", ttl: "30m" };

async function ask<T extends z.ZodType>(
  name: string,
  instructions: string,
  content: object[],
  shape: T,
  onText: (json: string) => void,
  { purse, until }: Means,
  { media = [], effort, most: wanted, patience = PATIENCE }: { media?: Attachment[]; effort: Effort; /** Several: the most that today's money allows. */ most: number | number[]; patience?: number },
): Promise<z.infer<T>> {
  const { $schema: _, ...schema } = z.toJSONSchema(shape);
  const video = media.some((item) => item.kind === "video");
  const free = content.reduce((sum: number, item) => sum + Buffer.byteLength((item as { text?: string }).text ?? ""), 0);
  const price = (most: number) => costOf({ fixed: instructions.length + JSON.stringify(schema).length, free, media, most });
  let [most, ...less] = [wanted].flat();
  while (less.length > 0 && !(await purse.room(price(most)))) [most, ...less] = less;
  return purse.pay(MODEL, price(most), async (report) => {
    const response = await openai(
      "responses",
      {
        model: MODEL,
        store: false,
        stream: true,
        reasoning: { effort },
        max_output_tokens: most,
        prompt_cache_options: CACHE,
        input: [fixed(instructions), { role: "user", content }],
        ...(video ? { tools: [{ type: "video_read", execution: "server" }] } : {}),
        text: { format: { type: "json_schema", name, strict: true, schema } },
      },
      { signal: within(until, patience) },
    );
    let json = "";
    let finished = false;
    for await (const event of serverEvents(response.body!)) {
      if (event.type === "response.output_text.delta") onText((json += event.delta));
      if (event.response?.usage) {
        // Also when it stopped early: those words were paid for too.
        const { usage } = event.response;
        report({ service: MODEL, input: usage.input_tokens, output: usage.output_tokens, microUsd: astraCost(usage) });
      }
      if (event.type === "response.completed") finished = true;
      else if (event.type === "response.failed" || event.type === "response.incomplete" || event.type === "error") {
        throw new Error(`Astra stopped early: ${event.type}`);
      }
    }
    if (!finished || !json) throw new Error("Astra returned no answer");
    return shape.parse(JSON.parse(json));
  });
}

type ServerEvent = { type: string; delta?: string; response?: { usage?: Parameters<typeof astraCost>[0] | null } };

async function* serverEvents(body: ReadableStream<Uint8Array>): AsyncGenerator<ServerEvent> {
  const decoder = new TextDecoder();
  let buffer = "";
  for await (const chunk of body as unknown as AsyncIterable<Uint8Array>) {
    buffer += decoder.decode(chunk, { stream: true });
    const events = buffer.split("\n\n");
    buffer = events.pop()!;
    for (const event of events) {
      const data = event.split("\n").find((line) => line.startsWith("data: "));
      if (data && data !== "data: [DONE]") yield JSON.parse(data.slice(6));
    }
  }
}
