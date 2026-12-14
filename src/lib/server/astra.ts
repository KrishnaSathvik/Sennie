import "server-only";
import { z } from "zod";
import { ACTIVITY_KINDS } from "@/lib/activities";
import { blockSchema } from "@/lib/blocks";
import { DANGERS } from "@/lib/help";
import { FILE_PROMPT, makePrompt } from "@/lib/server/prompts/make";
import { followUpPrompt, listenPrompt, REFLECT } from "@/lib/server/prompts/tasks";
import { openai } from "@/lib/server/services";
import type { MediaKind } from "@/lib/types";

const MODEL = "gpt-6.3-astra";
// Far more than a spoken reply needs. It only stops an answer that runs away.
const MOST_TOKENS = 8000;
// A two-handed piece is several hundred notes, and it has to think first.
const MOST_MAKING = 16_000;
type Effort = "low" | "medium";

const seconds = z.number().nullable();
const delivery = z.enum(["soft", "even", "lifted", "clear"]);
const written = z.object({ title: z.string(), items: z.array(z.string()) }).nullable();

// Order matters: it is the order Astra writes in. Danger is settled before anything is shown, looked up or said. Then Lilt speaks, then the rest.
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
  memories: z.array(z.object({ kind: z.enum(["person", "ongoing_activity", "preference", "plan", "fact"]), content: z.string(), asked: z.boolean() })),
  goals: z.array(z.object({ content: z.string(), kind: z.enum(ACTIVITY_KINDS).nullable() })),
  opener: z.string().nullable(),
});
const followUpSchema = z.object({ make: z.string().nullable(), delivery, reply: z.string(), written });
const makeSchema = z.object({ asked: z.array(z.string()), items: z.array(z.object({ replaces: z.number().nullable(), block: blockSchema })) });

export type Answer = z.infer<typeof answerSchema>;
export type Making = z.infer<typeof makeSchema>;
export type Delivery = z.infer<typeof delivery>;

export type Attachment = { kind: MediaKind; type: string; seconds: number; bytes: Buffer };

export type Background = {
  when: string;
  memories: string[];
  goals: string[];
  names: string[];
  sessions: string[];
  matches: string[];
  earlier: { you: string; lilt: string }[];
  /** Things Lilt made that are on their screen, one numbered line each. */
  shown: string[];
  /** Today's limits leave nothing for making things. */
  full?: boolean;
  /** Numbers Lilt may say, for where their phone is. */
  help: string;
  /** Something earlier in this talk was about danger, so nothing of it is kept for later. */
  afterDanger: boolean;
};

export type Spent = { service: string; input: number; output: number; microUsd: number };

const block = (title: string, lines: string[]) => lines.length > 0 && `${title}:\n- ${lines.join("\n- ")}`;

const earlierTalk = (turns: Background["earlier"]) =>
  turns.length > 0 && `Earlier in this talk:\n${turns.map((turn) => `Them: ${turn.you}\nYou: ${turn.lilt}`).join("\n")}`;

const onTheScreen = (shown: string[]) => shown.length > 0 && `On their screen, made by you:\n${shown.join("\n")}`;

const nothingLeft = (full?: boolean) =>
  full && "Nothing more can be made for their screen today: the daily limit is reached. Leave make null and never say that something is coming. If they want such a thing, say that it has to wait until tomorrow, and help in words now.";

/** One listen. onText gets the JSON so far each time more of it arrives. */
export async function listen(
  typed: string,
  attachments: Attachment[],
  background: Background,
  attempt: string | null,
  onText: (json: string) => void,
  onSpent: (spent: Spent) => void,
): Promise<Answer> {
  const known = [
    `It is ${background.when} for them.`,
    background.help,
    block("What you remember about them", background.memories),
    block("Goals they set", background.goals),
    block("Known names of topics, pieces and projects", background.names),
    block("Lately", background.sessions),
    block("Older talks that may matter", background.matches),
    earlierTalk(background.earlier),
    onTheScreen(background.shown),
    nothingLeft(background.full),
    attempt && `They just recorded a try. ${attempt}`,
    ...attachments.map((item, index) => `Attachment ${index + 1}: ${item.kind}${item.seconds ? `, ${item.seconds.toFixed(1)} seconds` : ""}`),
    typed ? `They typed: ${typed}` : "They typed nothing. Take it from the attachments.",
  ];
  const uploaded: string[] = [];
  try {
    const content: object[] = [{ type: "input_text", text: known.filter(Boolean).join("\n\n") }];
    for (const item of attachments) {
      const inline = () => `data:${item.type};base64,${item.bytes.toString("base64")}`;
      if (item.kind === "audio") content.push({ type: "input_audio", audio_url: inline() });
      else if (item.kind === "image") content.push({ type: "input_image", image_url: inline() });
      else {
        const id = await upload(item);
        uploaded.push(id);
        content.push({ type: "input_video_reference", execution: "server", file_id: id });
      }
    }
    // Hosted video cannot share a request with our own tools, so what Lilt wants to do first is a set of fields, not tools.
    return await ask("turn", listenPrompt(), content, answerSchema, onText, onSpent, { video: uploaded.length > 0, effort: "low" });
  } finally {
    await Promise.all(uploaded.map((id) => openai(`files/${id}`, null, { method: "DELETE" }).catch((error) => console.error("file", String(error)))));
  }
}

export function replyWith(
  typed: string,
  answer: Answer,
  results: object,
  background: Background,
  onText: (json: string) => void,
  onSpent: (spent: Spent) => void,
): Promise<z.infer<typeof followUpSchema>> {
  const { observations, intent, transcript, activities, look_up, recall, adjust, make, danger, sensitive } = answer;
  const asked = { open_link: answer.open_link, compare: answer.compare, measure: answer.measure };
  const text = [
    background.help,
    block("What you remember about them", background.memories),
    earlierTalk(background.earlier.slice(-3)),
    onTheScreen(background.shown),
    nothingLeft(background.full),
    `They typed: ${typed || "(nothing)"}`,
    `Your notes: ${JSON.stringify({ observations, intent, danger, sensitive, transcript, activities, look_up, recall, adjust, make, ...asked })}`,
    `Results: ${JSON.stringify(results)}`,
  ];
  return ask("reply", followUpPrompt(), [{ type: "input_text", text: text.filter(Boolean).join("\n\n") }], followUpSchema, onText, onSpent, {
    // Astra itself says when something needs thought. Several results at once do too.
    effort: answer.think || Object.keys(results).length > 1 ? "medium" : "low",
    // In danger nobody should wait long: after this, plain words written beforehand are spoken.
    patience: danger ? 20_000 : undefined,
  });
}

/** Writes the things for the screen. `known` is everything it may use, already in words. */
export function make(known: (string | false | null | undefined)[], photos: Attachment[], onSpent: (spent: Spent) => void): Promise<Making> {
  const content = [
    { type: "input_text", text: known.filter(Boolean).join("\n\n") },
    ...photos.map((item) => ({ type: "input_image", image_url: `data:${item.type};base64,${item.bytes.toString("base64")}` })),
  ];
  return ask("make", makePrompt(), content, makeSchema, () => {}, onSpent, { effort: "medium", most: MOST_MAKING });
}

/** One picture from words, as PNG. */
export async function draw(describe: string, onSpent: (spent: Spent) => void): Promise<Buffer> {
  const model = "gpt-image-2.6-flare";
  const response = await openai("images/generations", { model, prompt: describe, size: "1024x1024", quality: "medium", n: 1 }, { signal: AbortSignal.timeout(120_000) });
  const { data, usage } = (await response.json()) as { data?: { b64_json?: string }[]; usage?: { input_tokens: number; output_tokens: number } };
  // $5 and $30 per million tokens.
  if (usage) onSpent({ service: model, input: usage.input_tokens, output: usage.output_tokens, microUsd: usage.input_tokens * 5 + usage.output_tokens * 30 });
  if (!data?.[0]?.b64_json) throw new Error("no picture came back");
  return Buffer.from(data[0].b64_json, "base64");
}

/** One file, made by code that runs at OpenAI and never here. */
export async function makeFile(name: string, task: string, onSpent: (spent: Spent) => void): Promise<Buffer> {
  const response = await openai(
    "responses",
    {
      model: MODEL,
      store: false,
      reasoning: { effort: "low" },
      max_output_tokens: MOST_TOKENS,
      instructions: FILE_PROMPT,
      tools: [{ type: "code_interpreter", container: { type: "auto", memory_limit: "1g" } }],
      tool_choice: "required",
      input: [{ role: "user", content: [{ type: "input_text", text: `Name: ${name}\n\nTask: ${task}` }] }],
    },
    { signal: AbortSignal.timeout(180_000) },
  );
  type Cited = { type: string; container_id?: string; file_id?: string; filename?: string };
  const answer = (await response.json()) as { output?: { type: string; content?: { annotations?: Cited[] }[] }[]; usage?: { input_tokens: number; output_tokens: number } };
  const { input_tokens: input = 0, output_tokens: output = 0 } = answer.usage ?? {};
  onSpent({ service: `${MODEL} with a container`, input, output, microUsd: input * 8 + output * 40 + CONTAINER });
  const cited = (answer.output ?? []).flatMap((item) => item.content ?? []).flatMap((part) => part.annotations ?? []).filter((item) => item.type === "container_file_citation");
  const ending = name.split(".")[1];
  const found = cited.find((item) => item.filename === name) ?? cited.find((item) => item.filename?.toLowerCase().endsWith(`.${ending}`));
  if (!found) throw new Error("no file came back");
  const file = await openai(`containers/${found.container_id}/files/${found.file_id}/content`, null, { method: "GET", signal: AbortSignal.timeout(60_000) });
  return Buffer.from(await file.arrayBuffer());
}
// A careful guess for one short session, in millionths of a dollar.
const CONTAINER = 30_000;

/** A few sentences about a week or month, from counted facts only. */
export async function reflect(facts: object, onSpent: (spent: Spent) => void): Promise<string> {
  const answer = await ask(
    "reflection",
    REFLECT,
    [{ type: "input_text", text: JSON.stringify(facts) }],
    z.object({ text: z.string() }),
    () => {},
    onSpent,
    { effort: "low" },
  );
  return answer.text;
}

async function upload(item: Attachment): Promise<string> {
  const form = new FormData();
  form.set("purpose", "user_data");
  form.set("expires_after[anchor]", "created_at");
  form.set("expires_after[seconds]", "3600"); // Deleted right after use. This is for when that fails.
  form.set("file", new Blob([new Uint8Array(item.bytes)], { type: item.type }), item.type === "video/webm" ? "video.webm" : item.type === "video/quicktime" ? "video.mov" : "video.mp4");
  const response = await openai("files", form, { signal: AbortSignal.timeout(60_000) });
  return ((await response.json()) as { id: string }).id;
}

async function ask<T extends z.ZodType>(
  name: string,
  instructions: string,
  content: object[],
  shape: T,
  onText: (json: string) => void,
  onSpent: (spent: Spent) => void,
  { video = false, effort, most = MOST_TOKENS, patience = 180_000 }: { video?: boolean; effort: Effort; most?: number; patience?: number },
): Promise<z.infer<T>> {
  const { $schema: _, ...schema } = z.toJSONSchema(shape);
  const response = await openai(
    "responses",
    {
      model: MODEL,
      store: false,
      stream: true,
      reasoning: { effort },
      max_output_tokens: most,
      instructions,
      input: [{ role: "user", content }],
      ...(video ? { tools: [{ type: "video_read", execution: "server" }] } : {}),
      text: { format: { type: "json_schema", name, strict: true, schema } },
    },
    { signal: AbortSignal.timeout(patience) },
  );
  let json = "";
  let finished = false;
  for await (const event of serverEvents(response.body!)) {
    if (event.type === "response.output_text.delta") onText((json += event.delta));
    if (event.response?.usage) {
      // Also when it stopped early: those words were paid for too.
      const { input_tokens: input, output_tokens: output } = event.response.usage;
      // $8 and $40 per million tokens, so 8 and 40 millionths of a dollar each.
      onSpent({ service: MODEL, input, output, microUsd: input * 8 + output * 40 });
    }
    if (event.type === "response.completed") finished = true;
    else if (event.type === "response.failed" || event.type === "response.incomplete" || event.type === "error") {
      throw new Error(`Astra stopped early: ${event.type}`);
    }
  }
  if (!finished || !json) throw new Error("Astra returned no answer");
  return shape.parse(JSON.parse(json));
}

type ServerEvent = { type: string; delta?: string; response?: { usage?: { input_tokens: number; output_tokens: number } | null } };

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
