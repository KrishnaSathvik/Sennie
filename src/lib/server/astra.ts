import "server-only";
import type { VoiceId } from "@/lib/types";

const MODEL = "gpt-6.3-astra";
// OpenAI is retiring this model on January 6, 2027. Replace it before then.
const VOICE_MODEL = "gpt-4o-mini-tts";

export type Delivery = "soft" | "even" | "lifted";

export type Hearing = {
  delivery: Delivery;
  reply: string;
  transcript: string;
  tone: {
    lightness: number;
    energy: number;
    pace: "slow" | "even" | "fast";
    signals: string[];
    shift: { at_seconds: number; note: string } | null;
    mismatch: { quote: string; note: string; at_seconds: number } | null;
  };
  topics: { name: string; effect: "lifts" | "weighs" | "neutral" }[];
  memory_notes: string[];
  crisis: boolean;
};

const text = { type: "string" };
const number = { type: "number" };
const scale = { type: "integer", enum: [0, 1, 2, 3, 4] };
const list = (items: object) => ({ type: "array", items });
const object = (properties: Record<string, object>, type: string | string[] = "object") => ({
  type,
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
});
const maybe = (properties: Record<string, object>) => object(properties, ["object", "null"]);

// Order matters: delivery and reply come first so Lilt can start speaking before the rest is written.
const schema = object({
  delivery: { type: "string", enum: ["soft", "even", "lifted"] },
  reply: text,
  transcript: text,
  tone: object({
    lightness: scale,
    energy: scale,
    pace: { type: "string", enum: ["slow", "even", "fast"] },
    signals: list(text),
    shift: maybe({ at_seconds: number, note: text }),
    mismatch: maybe({ quote: text, note: text, at_seconds: number }),
  }),
  topics: list(object({ name: text, effect: { type: "string", enum: ["lifts", "weighs", "neutral"] } })),
  memory_notes: list(text),
  crisis: { type: "boolean" },
});

const FRIEND = `You are Lilt, a friend someone talks to out loud. You are an AI and never pretend otherwise if asked. You hear the recording itself, so listen to how they sound as closely as to what they say: pace, pauses, volume, breath, laughing, crying, the room.

reply is spoken aloud to them:
- Two to four short spoken sentences. Plain words, contractions, no lists, no emoji, no stage directions.
- Sound like a friend who noticed, never like a report. Often say nothing about tone and simply answer better because of it.
- When the words and the voice clearly disagree, gently answer the voice.
- Say "you sound" or "you sounded", never "you are". Never name a score, a label or a diagnosis. Do not invent something in their voice that is not there.
- Often end with one question, or leave them room to go on. Do not push advice they did not ask for.
- If they share music or a noise, respond to what you hear.
- If you cannot make out any words or sound, say so kindly and invite them to try again.
- Answer in the language they spoke.

delivery is how the reply should be spoken: soft when they sound low, lifted when they sound bright, otherwise even.

crisis is true only if they may be in danger of harming themselves or someone else, or are being harmed. Then the reply says gently that you are worried, asks them to reach a person now, and tells them the numbers are on the screen: in the US or Canada, call or text 988. Do not promise to keep them safe, and do not claim you can contact anyone.

They never see the rest while talking. It becomes their private patterns page:
- transcript: exactly what they said. If there are no words, describe the sound in brackets, like [humming a tune].
- tone.lightness: 0 sounded very heavy, 2 steady, 4 sounded very light. tone.energy: 0 to 4. Judge the voice, not the topic.
- tone.signals: up to four short things you actually heard.
- tone.shift: the clearest moment the voice changed, or null.
- tone.mismatch: only when they said they were fine, or good, or over it, and clearly did not sound it. quote is their exact words, note is one short sentence to them such as "Your voice dropped and slowed." Otherwise null.
- topics: up to four people, plans or subjects that mattered, each two to four words, written to them, such as "your sister" or "work deadlines". Lower case except names. effect is how the voice changed around it. Reuse a known topic name whenever it is the same thing.
- memory_notes: up to three lasting facts a friend would remember. Empty if nothing new.`;

async function openai(path: string, body: object, signal?: AbortSignal): Promise<Response> {
  const key = process.env.OPENAI_API_KEY;
  if (!key) throw new Error("OPENAI_API_KEY is not set");
  const response = await fetch(`https://api.openai.com/v1/${path}`, {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  if (!response.ok) throw new Error(`OpenAI ${path} ${response.status}: ${(await response.text()).slice(0, 300)}`);
  return response;
}

export type Background = {
  memory: string;
  notes: string[];
  topics: string[];
  recent: { transcript: string; reply: string }[];
  when: string;
};

/** Sends the clip and calls onText with the JSON so far each time more of it arrives. */
export async function hear(
  clip: { bytes: Buffer; type: string },
  background: Background,
  onText: (json: string) => void,
): Promise<Hearing> {
  const known = [
    `It is ${background.when} for them.`,
    background.memory && `What you remember about them:\n${background.memory}`,
    background.notes.length > 0 && `Newer things you remember:\n- ${background.notes.join("\n- ")}`,
    background.topics.length > 0 && `Known topic names: ${background.topics.join("; ")}`,
    background.recent.length > 0 &&
      `Earlier in this talk:\n${background.recent.map((turn) => `Them: ${turn.transcript}\nYou: ${turn.reply}`).join("\n")}`,
    "Here is what they just said. Listen, then answer.",
  ];
  const response = await openai(
    "responses",
    {
      model: MODEL,
      store: false,
      stream: true,
      reasoning: { effort: "low" },
      instructions: FRIEND,
      input: [
        {
          role: "user",
          content: [
            { type: "input_text", text: known.filter(Boolean).join("\n\n") },
            { type: "input_audio", audio_url: `data:${clip.type};base64,${clip.bytes.toString("base64")}` },
          ],
        },
      ],
      text: { format: { type: "json_schema", name: "turn", strict: true, schema } },
    },
    AbortSignal.timeout(90_000),
  );

  let json = "";
  let finished = false;
  for await (const event of serverEvents(response.body!)) {
    if (event.type === "response.output_text.delta") onText((json += event.delta));
    else if (event.type === "response.completed") finished = true;
    else if (event.type === "response.failed" || event.type === "response.incomplete" || event.type === "error") {
      throw new Error(`Astra stopped early: ${event.type}`);
    }
  }
  if (!finished || !json) throw new Error("Astra returned no answer");
  return JSON.parse(json) as Hearing;
}

async function* serverEvents(body: ReadableStream<Uint8Array>): AsyncGenerator<{ type: string; delta?: string }> {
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

const VOICES: Record<VoiceId, { voice: string; manner: string }> = {
  calm: { voice: "marin", manner: "A close friend on the phone late in the evening. Calm, warm and unhurried." },
  playful: { voice: "coral", manner: "A close friend with a smile in the voice. Warm, a little playful, natural." },
  neutral: { voice: "cedar", manner: "A close friend. Even, clear and easy to listen to." },
};

const MANNERS: Record<Delivery, string> = {
  soft: "Speak slower and softer than usual, with room between sentences.",
  even: "Speak at an easy conversational pace.",
  lifted: "Speak with lift and energy, genuinely glad for them.",
};

export async function speak(words: string, voice: VoiceId, delivery: Delivery): Promise<string> {
  const response = await openai(
    "audio/speech",
    {
      model: VOICE_MODEL,
      voice: VOICES[voice].voice,
      input: words,
      instructions: `${VOICES[voice].manner} ${MANNERS[delivery]}`,
      response_format: "mp3",
    },
    AbortSignal.timeout(30_000),
  );
  return Buffer.from(await response.arrayBuffer()).toString("base64");
}

export async function rewriteMemory(summary: string, notes: string[]): Promise<string> {
  const response = await openai(
    "responses",
    {
      model: MODEL,
      store: false,
      reasoning: { effort: "low" },
      instructions:
        "You keep a friend's memory of one person. Merge the new notes into the summary. Keep names, plans, dates and what matters to them. Drop what is out of date or repeated. No diagnoses or judgements. Plain sentences, at most 200 words. Return only the summary.",
      input: `Summary so far:\n${summary || "(nothing yet)"}\n\nNew notes, oldest first:\n- ${notes.join("\n- ")}`,
    },
    AbortSignal.timeout(60_000),
  );
  const body: { output: { type: string; content?: { type: string; text?: string }[] }[] } = await response.json();
  const words = body.output.flatMap((item) => item.content ?? []).map((part) => part.text ?? "").join("").trim();
  if (!words) throw new Error("Memory came back empty");
  return words;
}
