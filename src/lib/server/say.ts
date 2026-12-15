import "server-only";
import { voiceCost } from "@/lib/budget";
import type { Danger } from "@/lib/help";
import type { Delivery } from "@/lib/server/astra";
import { claim, settle, writeDown, type Claim } from "@/lib/server/money";
import { speaker } from "@/lib/server/run-turn";
import type { TurnEvent, VoiceId } from "@/lib/types";

type Job = { userId: string; network: string; /** Null when the turn is not kept. */ turnId: string | null; voice: VoiceId; reply: string; delivery: string; danger: Danger | null; until: AbortSignal };

/** Has a finished reply read out, as paid work of its own. It sends nothing when today's limits do not allow it, and says why. */
export async function readAloud({ userId, network, turnId, voice: who, reply, delivery, danger, until }: Job, send: (event: TurnEvent) => void): Promise<"said" | Exclude<Claim, "go">> {
  const id = crypto.randomUUID();
  const started = await claim({ id, userId, network, work: "look-back", hold: voiceCost(reply) });
  if (started.answer !== "go") return started.answer;
  const voice = speaker(who, send, { purse: started.purse, until });
  try {
    voice.follow(JSON.stringify({ delivery: delivery as Delivery, reply }), danger);
    await voice.finished();
  } finally {
    voice.close();
    await settle(id, started.purse, false);
    await writeDown(userId, turnId, started.purse);
  }
  return "said";
}
