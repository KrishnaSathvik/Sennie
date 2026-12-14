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

// One sentence takes a second or two. Longer than this and it is better to ask again, or to let them read it.
const PATIENCE = 12_000;

/** Says exactly these words. Returns base64 MP3, or null when it could not be said, also not the second time. */
export async function speak(words: string, voice: VoiceId, delivery: Delivery, onSpent: (spent: Spent) => void): Promise<string | null> {
  for (let tries = 0; tries < 2; tries++) {
    try {
      return await sayOnce(words, voice, delivery, onSpent);
    } catch (error) {
      console.error("voice", String(error));
    }
  }
  return null;
}

async function sayOnce(words: string, voice: VoiceId, delivery: Delivery, onSpent: (spent: Spent) => void): Promise<string> {
  const response = await openai(
    "audio/speech",
    {
      model: VOICE_MODEL,
      voice: VOICES[voice].voice,
      input: words,
      instructions: `${VOICES[voice].manner} ${MANNERS[delivery]}`,
      response_format: "mp3",
    },
    { signal: AbortSignal.timeout(PATIENCE) },
  );
  const sound = Buffer.from(await response.arrayBuffer());
  if (sound.length === 0) throw new Error("no sound came back");
  // About 1.5 cents a minute, and about 900 characters a minute.
  onSpent({ service: VOICE_MODEL, input: words.length, output: 0, microUsd: words.length * 17 });
  return sound.toString("base64");
}
