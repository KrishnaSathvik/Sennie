import "server-only";
import type { Delivery, Spent } from "@/lib/server/astra";
import { openai } from "@/lib/server/services";
import type { VoiceId } from "@/lib/types";

// OpenAI turns this model off on January 6, 2027. Only this file knows which voice service is used.
const VOICE_MODEL = "gpt-4o-mini-tts";

const VOICES: Record<VoiceId, { voice: string; manner: string }> = {
  calm: { voice: "marin", manner: "A close friend on the phone late in the evening. Calm, warm and unhurried." },
  playful: { voice: "coral", manner: "A close friend with a smile in the voice. Warm, a little playful, natural." },
  neutral: { voice: "cedar", manner: "A close friend. Even, clear and easy to listen to." },
};

const MANNERS: Record<Delivery, string> = {
  soft: "Speak slower and softer than usual, with room between sentences.",
  even: "Speak at an easy conversational pace.",
  lifted: "Speak with lift and energy, genuinely glad for them.",
  clear: "Speak clearly and evenly, a touch slower on the words that matter.",
};

/** Says exactly these words. Returns base64 MP3. */
export async function speak(words: string, voice: VoiceId, delivery: Delivery, onSpent: (spent: Spent) => void): Promise<string> {
  const response = await openai(
    "audio/speech",
    {
      model: VOICE_MODEL,
      voice: VOICES[voice].voice,
      input: words,
      instructions: `${VOICES[voice].manner} ${MANNERS[delivery]}`,
      response_format: "mp3",
    },
    { signal: AbortSignal.timeout(30_000) },
  );
  // About 1.5 cents a minute, and about 900 characters a minute.
  onSpent({ service: VOICE_MODEL, input: words.length, output: 0, microUsd: words.length * 17 });
  return Buffer.from(await response.arrayBuffer()).toString("base64");
}
