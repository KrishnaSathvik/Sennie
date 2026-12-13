import "server-only";
import { z } from "zod";
import { ACTIVITY_KINDS } from "@/lib/activities";
import { followUpPrompt, listenPrompt, REFLECT } from "@/lib/server/prompts/tasks";
import { openai } from "@/lib/server/services";
import type { MediaKind } from "@/lib/types";

const MODEL = "gpt-6.3-astra";
// Far more than a spoken reply needs. It only stops an answer that runs away.
const MOST_TOKENS = 8000;
type Effort = "low" | "medium";

const seconds = z.number().nullable();
const delivery = z.enum(["soft", "even", "lifted", "clear"]);
const written = z.object({ title: z.string(), items: z.array(z.string()) }).nullable();

// Order matters: it is the order Astra writes in. What it noticed shows first, then Lilt speaks, then the rest.
const answerSchema = z.object({
  observations: z.array(
    z.object({ attachment: z.number().nullable(), note: z.string(), start: seconds, end: seconds, uncertainty: z.string().nullable() }),
  ),
  intent: z.string(),
  look_up: z.string().nullable(),
  open_link: z.boolean(),
  recall: z.string().nullable(),
  compare: z.boolean(),
  measure: z.boolean(),
  think: z.boolean(),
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
    }),
  ),
  topics: z.array(z.string()),
  memories: z.array(z.object({ kind: z.enum(["person", "ongoing_activity", "preference", "plan", "fact"]), content: z.string() })),
  goals: z.array(z.object({ content: z.string(), kind: z.enum(ACTIVITY_KINDS).nullable() })),
  opener: z.string().nullable(),
  crisis: z.boolean(),
});
const followUpSchema = z.object({ delivery, reply: z.string(), written });

export type Answer = z.infer<typeof answerSchema>;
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
};

export type Spent = { service: string; input: number; output: number; microUsd: number };

const block = (title: string, lines: string[]) => lines.length > 0 && `${title}:\n- ${lines.join("\n- ")}`;

const earlierTalk = (turns: Background["earlier"]) =>
  turns.length > 0 && `Earlier in this talk:\n${turns.map((turn) => `Them: ${turn.you}\nYou: ${turn.lilt}`).join("\n")}`;

/** One listen. onText gets the JSON so far each time more of it arrives. */
export async function listen(
  typed: string,
  attachments: Attachment[],
  background: Background,
  onText: (json: string) => void,
  onSpent: (spent: Spent) => void,
): Promise<Answer> {
  const known = [
    `It is ${background.when} for them.`,
    block("What you remember about them", background.memories),
    block("Goals they set", background.goals),
    block("Known names of topics, pieces and projects", background.names),
    block("Lately", background.sessions),
    block("Older talks that may matter", background.matches),
    earlierTalk(background.earlier),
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
  const { observations, intent, transcript, activities, look_up, recall } = answer;
  const asked = { open_link: answer.open_link, compare: answer.compare, measure: answer.measure };
  const text = [
    block("What you remember about them", background.memories),
    earlierTalk(background.earlier.slice(-3)),
    `They typed: ${typed || "(nothing)"}`,
    `Your notes: ${JSON.stringify({ observations, intent, transcript, activities, look_up, recall, ...asked })}`,
    `Results: ${JSON.stringify(results)}`,
  ];
  return ask("reply", followUpPrompt(), [{ type: "input_text", text: text.filter(Boolean).join("\n\n") }], followUpSchema, onText, onSpent, {
    // Astra itself says when something needs thought. Several results at once do too.
    effort: answer.think || Object.keys(results).length > 1 ? "medium" : "low",
  });
}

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
  { video = false, effort }: { video?: boolean; effort: Effort },
): Promise<z.infer<T>> {
  const { $schema: _, ...schema } = z.toJSONSchema(shape);
  const response = await openai(
    "responses",
    {
      model: MODEL,
      store: false,
      stream: true,
      reasoning: { effort },
      max_output_tokens: MOST_TOKENS,
      instructions,
      input: [{ role: "user", content }],
      ...(video ? { tools: [{ type: "video_read", execution: "server" }] } : {}),
      text: { format: { type: "json_schema", name, strict: true, schema } },
    },
    { signal: AbortSignal.timeout(180_000) },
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
