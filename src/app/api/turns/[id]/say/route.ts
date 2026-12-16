import { z } from "zod";
import { db, isUuid, must, withUser } from "@/lib/server/db";
import { networkOf } from "@/lib/server/limits";
import { readAloud } from "@/lib/server/say";
import { stream } from "@/lib/server/stream";
import { findTurn } from "@/lib/server/turns";
import type { VoiceId } from "@/lib/types";

export const maxDuration = 120;
const DEADLINE = 100_000;

const bodySchema = z.object({ private: z.object({ text: z.string().trim().min(1).max(4000), careful: z.boolean() }).optional() });

/** Reads one reply out loud, because they asked for it. Nothing that is said here is kept. */
export const POST = withUser<{ params: Promise<{ id: string }> }>(async (request, user, { params }) => {
  const { id } = await params;
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!isUuid(id) || !parsed.success) return Response.json({ error: "bad-request" }, { status: 400 });
  const hidden = parsed.data.private;
  const saved = hidden ? null : await findTurn(id, user.id);
  if (!hidden && !saved) return Response.json({ error: "not-found" }, { status: 404 });
  const { voice }: { voice: VoiceId } = must(await db().from("users").upsert({ id: user.id }).select("voice").single());
  const left = new AbortController(); // Once they stop it or leave, the sentences that are left are not made. Vercel tells the request, see vercel.json.
  const what = saved ? { turnId: id, reply: saved.turn.reply, delivery: saved.delivery, danger: saved.turn.danger } : { turnId: null, reply: hidden!.text, delivery: hidden!.careful ? "soft" : "even", danger: null };
  return stream(async (send) => {
    const answer = await readAloud({ userId: user.id, network: networkOf(request), voice, ...what, until: AbortSignal.any([left.signal, request.signal, AbortSignal.timeout(DEADLINE)]) }, send);
    send(answer === "said" ? { type: "voice-end" } : { type: "error", code: answer === "limit" ? "limit" : "failed" });
  }, () => left.abort());
});
