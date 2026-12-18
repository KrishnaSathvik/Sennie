import { z } from "zod";
import type { Creation } from "@/lib/blocks";
import { LIVE_AHEAD, LIVE_SECOND } from "@/lib/budget";
import { validZone } from "@/lib/dates";
import { shownSchema } from "@/lib/server/creations";
import { db, must, withUser } from "@/lib/server/db";
import { networkOf } from "@/lib/server/limits";
import { followCall, hangUp, openCall, readPass, writePass, type Talk } from "@/lib/server/live";
import { claim, settle, writeDown } from "@/lib/server/money";
import { callStream } from "@/lib/server/stream";
import type { CallEvent, VoiceId } from "@/lib/types";

export const maxDuration = 300;
/** Something else of theirs may still be finishing. */
const IN_LINE = 8;

const said = (most: number) => z.array(z.object({ you: z.string().max(4000), lilt: z.string().max(most) })).max(6).default([]);
const bodySchema = z
  .object({
    conversation: z.uuid(),
    zone: z.string().max(80),
    private: z.boolean(),
    earlier: said(2000),
    before: said(300),
    made: shownSchema.default([]),
    offer: z.string().min(1).max(30_000).optional(),
    pass: z.string().max(40_000).optional(),
    /** Sound the request before had not handed to Astra yet, sealed. At most half a minute. */
    sound: z.string().max(2_000_000).optional(),
  })
  .refine((body) => !body.offer !== !body.pass);

/** A live call. The response lasts as long as the call does, or until it is time to ask again. */
export const POST = withUser(async (request, user) => {
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "bad-request" }, { status: 400 });
  const body = parsed.data;
  const from = body.pass ? readPass(body.pass, user.id) : null;
  if (body.pass && (!from || from.conversation !== body.conversation || from.private !== body.private)) return Response.json({ error: "bad-request" }, { status: 400 });

  const zone = validZone(body.zone);
  const network = networkOf(request);
  const left = new AbortController();
  const gone = AbortSignal.any([left.signal, request.signal]); // Vercel tells the request, see vercel.json. Elsewhere the response hears it.
  return callStream(async (send) => {
    const id = from?.claim ?? crypto.randomUUID();
    let session = from?.session ?? null;
    let talk: Talk | null = null;
    let next: string | null = null;
    let sound: string | null = null;
    let moved: Promise<void> | null = null;
    let why: Extract<CallEvent, { type: "over" }>["why"] = "failed";
    try {
      const me: { voice: VoiceId; memory_enabled: boolean; insights_enabled: boolean } = must(await db().from("users").upsert({ id: user.id, time_zone: zone }).select("voice, memory_enabled, insights_enabled").single());
      const ask = () => claim({ id, userId: user.id, network, work: "talk", hold: Math.ceil(LIVE_AHEAD * LIVE_SECOND) });
      let started = await ask();
      for (let tries = 0; started.answer === "busy" && tries < IN_LINE && !gone.aborted; tries++) {
        await new Promise((resolve) => setTimeout(resolve, 600));
        started = await ask();
      }
      if (started.answer !== "go") why = started.answer === "limit" ? "limit" : "busy";
      else {
        talk = { call: from?.call ?? { id, began: Date.now() }, id, userId: user.id, settings: { memory: me.memory_enabled, measuring: me.insights_enabled, guest: user.is_anonymous ?? false }, network, conversationId: body.conversation, isPrivate: body.private, memoryOn: me.memory_enabled && !body.private, zone, purse: started.purse, earlier: body.earlier, before: body.before, made: body.made as Creation[] };
        if (!session) {
          const opened = await openCall(talk, me.voice, body.offer!);
          session = opened.session;
          talk.call.began = Date.now();
          send({ type: "answer", answer: opened.answer });
        }
        const end = await followCall(talk, session, from, body.sound ?? null, send, gone);
        session = null; // It is over, or on its way to the next request.
        if (end.why === "again") [next, sound, moved] = [writePass(end.pass), end.sound, end.moved];
        else why = end.why;
      }
    } catch (error) {
      console.error("live", String(error));
    }
    if (session) await hangUp(session).catch(() => {});
    if (talk) {
      await settle(id, talk.purse, true);
      await writeDown(user.id, null, talk.purse);
    }
    send(next ? { type: "again", pass: next, ...(sound ? { sound } : {}) } : { type: "over", why });
    await moved;
  }, () => left.abort());
});
