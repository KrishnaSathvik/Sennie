import { z } from "zod";
import { localMoment, validZone } from "@/lib/dates";
import { gatherBackground, markCut } from "@/lib/server/background";
import { db, isUuid, must, withUser } from "@/lib/server/db";
import { countryOf } from "@/lib/help";
import { holdFor, MOST_MEDIA } from "@/lib/budget";
import { appNow } from "@/lib/server/app-now";
import { networkOf } from "@/lib/server/limits";
import { claim } from "@/lib/server/money";
import { roomToMake } from "@/lib/server/make";
import { shownSchema } from "@/lib/server/creations";
import { dropMedia, findPiece, runTurn, type MediaRow } from "@/lib/server/run-turn";
import { readAloud } from "@/lib/server/say";
import { stream } from "@/lib/server/stream";
import { findTurn, toTurn, TURN_FIELDS } from "@/lib/server/turns";
import { workQueue } from "@/lib/server/worker";
import { speakable } from "@/lib/reply-stream";
import type { Creation, Music } from "@/lib/blocks";
import type { TurnEvent, VoiceId } from "@/lib/types";

export const maxDuration = 300;
/** Everything a message asks of others ends before the server itself stops, so that there is always time to save or to say so. */
const DEADLINE = 270_000;
/** How long a message waits for the one before it, for something being made, or for a place when many people talk at once: 90 seconds. */
const IN_LINE = 120;

const bodySchema = z.object({
  id: z.uuid(),
  conversation: z.uuid(),
  text: z.string().trim().max(4000),
  media: z.array(z.uuid()).max(MOST_MEDIA),
  look: z.array(z.uuid()).max(MOST_MEDIA).default([]),
  speak: z.boolean().default(true),
  zone: z.string().max(80),
  private: z.boolean(),
  earlier: z.array(z.object({ you: z.string().max(4000), lilt: z.string().max(2000) })).max(6).optional(),
  before: z.array(z.object({ you: z.string().max(400), lilt: z.string().max(300) })).max(6).optional(),
  cut: z.object({ turn: z.uuid(), words: z.number().int().min(0).max(5000) }).optional(),
  practice: z.uuid().optional(),
  made: shownSchema.optional(),
});

/** The turns in one talk, or on one day. */
export const GET = withUser(async (request, user) => {
  const params = new URL(request.url).searchParams;
  const conversation = params.get("conversation");
  const day = params.get("day");
  let query = db().from("turns").select(TURN_FIELDS).eq("user_id", user.id).order("created_at", { ascending: false }).order("id").limit(200);
  if (isUuid(conversation)) query = query.eq("conversation_id", conversation);
  else if (day && /^\d{4}-\d{2}-\d{2}$/.test(day)) query = query.eq("local_day", day);
  else return Response.json({ error: "bad-request" }, { status: 400 });
  // The newest ones, in the order they were said.
  return Response.json(must(await query).map(toTurn).reverse());
});

export const POST = withUser(async (request, user) => {
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success || (parsed.data.text === "" && parsed.data.media.length === 0) || parsed.data.media.length + parsed.data.look.length > MOST_MEDIA) {
    return Response.json({ error: "bad-request" }, { status: 400 });
  }
  const body = parsed.data;
  const until = AbortSignal.timeout(DEADLINE);
  const network = networkOf(request);
  const zone = validZone(body.zone);
  const { day, hour } = localMoment(zone);
  const profile: { voice: VoiceId; memory_enabled: boolean; insights_enabled: boolean } = must(
    await db().from("users").upsert({ id: user.id, time_zone: zone }).select("voice, memory_enabled, insights_enabled").single(),
  );

  // A retry of a turn that did get through: speak the saved reply again.
  const speakSaved = async (saved: NonNullable<Awaited<ReturnType<typeof findTurn>>>, send: (event: TurnEvent) => void) => {
    const { danger, country, reply } = saved.turn;
    if (danger) send({ type: "help", danger, country });
    // Saying it again costs again. When today's money is gone, they read it.
    const said = body.speak && (await readAloud({ userId: user.id, network, turnId: saved.turn.id, voice: profile.voice, reply, delivery: saved.delivery, danger, until }, send));
    if (said !== "said") {
      send({ type: "text", text: speakable(reply) });
      if (body.speak) send({ type: "voice", audio: null, text: speakable(reply) });
    }
    send({ type: "voice-end" });
    send({ type: "saved", turn: saved.turn });
  };
  const earlier = await findTurn(body.id, user.id);
  if (earlier) return stream((send) => speakSaved(earlier, send));

  const rows: (MediaRow & { bytes: number; checked: boolean })[] = must(
    await db()
      .from("media_assets")
      .select("id, kind, type, seconds, peaks, path, bytes, checked")
      .eq("user_id", user.id)
      .eq("status", "ready")
      .is("turn_id", null)
      .in("id", body.media),
  );
  const media = body.media.map((id) => rows.find((row) => row.id === id));
  // Only what they themselves shared, in this same talk. Nothing of a private talk is kept, so there is nothing to find.
  type Kept = MediaRow & { bytes: number; checked: boolean };
  const kept: Kept[] =
    body.look.length === 0 || body.private
      ? []
      : (must(
          await db()
            .from("media_assets")
            .select("id, kind, type, seconds, peaks, path, bytes, checked, turns!media_assets_turn_id_fkey!inner(conversation_id)")
            .eq("user_id", user.id)
            .eq("status", "ready")
            .eq("turns.conversation_id", body.conversation)
            .in("id", body.look),
        ) as unknown as Kept[]);
  // A retry can arrive in the moment its first try is being saved, when the media is already taken.
  const working = must(await db().from("turn_claims").select("turn_id").eq("turn_id", body.id).eq("user_id", user.id)).length > 0; // Or it was cancelled, which is settled below.
  if ((media.includes(undefined) || kept.length < new Set(body.look).size) && !working) return Response.json({ error: "bad-media" }, { status: 400 });

  const shown = (body.private && body.made) || [];
  const mine = shown.find((item): item is Creation & { block: Music } => item.id === body.practice && item.block.type === "music");
  // Nothing to hold it against is no reason not to listen to it.
  const practice = !body.practice ? null : body.private ? (mine ?? null) : await findPiece(body.practice, user.id);

  // Nobody measured it, so it is held back at the longest a file of this size can be.
  const timed = [...rows, ...kept].map(({ kind, seconds, checked, bytes }) => ({ kind, seconds: checked || kind === "image" ? seconds : Math.min(20 * 60, Math.max(seconds, bytes / 750)) }));
  const ask = () => claim({ id: body.id, userId: user.id, network, work: "talk", hold: holdFor(timed) });
  let started = await ask();
  if (started.answer === "limit") return Response.json({ error: "limit" }, { status: 429 });

  return stream(async (send) => {
    for (let tries = 0; started.answer === "busy" && tries < IN_LINE; tries++) {
      await new Promise((resolve) => setTimeout(resolve, 750));
      started = await ask();
      if (tries % 10 === 9) send({ type: "stage", stage: "understanding" }); // A sign of life.
    }
    if (started.answer === "cancelled") {
      await dropMedia({ userId: user.id, media: rows });
      return send({ type: "cancelled" });
    }
    if (started.answer === "limit") return send({ type: "error", code: "limit" });
        // A retry while the first try is still working: wait for its reply instead of paying twice.
    if (started.answer === "wait") return speakSaved(await waitForSaved(body.id, user.id), send);
    if (started.answer !== "go") throw new Error("too much is going on at once");
    const { purse } = started;
    await runTurn(
      {
        id: body.id,
        userId: user.id,
        conversationId: body.conversation,
        typed: body.text,
        media: [...(media as MediaRow[]), ...kept.map(({ id, kind, type, seconds, peaks, path }) => ({ id, kind, type, seconds, peaks, path, again: true }))],
        day,
        hour,
        country: countryOf(zone),
        voice: body.speak ? profile.voice : null,
        memoryOn: profile.memory_enabled && !body.private,
        isPrivate: body.private,
        practice,
        means: { purse, until },
        background: async () => {
          if (body.cut && !body.private) await markCut(user.id, body.conversation, body.cut);
          const [known, room, now] = await Promise.all([
            gatherBackground(user.id, body.conversation, body.text, zone, body.private ? (body.earlier ?? []) : null, profile.memory_enabled && !body.private, shown as Creation[], body.private ? body.before : undefined),
            roomToMake(user.id, network, holdFor(timed)),
            appNow(
              { memory: profile.memory_enabled, measuring: profile.insights_enabled, guest: user.is_anonymous ?? false },
              { userId: user.id, isPrivate: body.private, message: { typed: body.text !== "", kinds: [...rows, ...kept].map(({ kind }) => kind) }, zone, held: holdFor(timed) },
            ),
          ]);
          return { ...known, full: !room, now };
        },
      },
      send,
    );
    // They have their reply by now. Measuring goes on behind it.
    if (!body.private && rows.some((row) => row.kind !== "image")) await workQueue();
  });
});

async function waitForSaved(id: string, userId: string) {
  for (let tries = 0; tries < 280; tries++) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    // Read the claim first: it only ends after the turn is saved or given up on.
    const claims = must(await db().from("turn_claims").select("turn_id").eq("turn_id", id).eq("cancelled", false));
    const saved = await findTurn(id, userId);
    if (saved) return saved;
    if (claims.length === 0) break;
  }
  throw new Error("the first try did not finish");
}
