import { after } from "next/server";
import { z } from "zod";
import { localMoment, validZone } from "@/lib/dates";
import { gatherBackground, markCut } from "@/lib/server/background";
import { db, isUuid, must, withUser } from "@/lib/server/db";
import { countryOf } from "@/lib/help";
import { limits, networkOf, reserve } from "@/lib/server/limits";
import { roomToMake } from "@/lib/server/make";
import { shownSchema } from "@/lib/server/creations";
import { findPiece, runTurn, speaker, type MediaRow } from "@/lib/server/run-turn";
import { findTurn, toTurn, TURN_FIELDS } from "@/lib/server/turns";
import type { Delivery } from "@/lib/server/astra";
import type { Creation, Music } from "@/lib/blocks";
import type { TurnEvent, VoiceId } from "@/lib/types";

export const maxDuration = 300;

const bodySchema = z.object({
  id: z.uuid(),
  conversation: z.uuid(),
  text: z.string().trim().max(4000),
  media: z.array(z.uuid()).max(4),
  zone: z.string().max(80),
  private: z.boolean(),
  earlier: z.array(z.object({ you: z.string().max(4000), lilt: z.string().max(2000) })).max(6).optional(),
  cut: z.object({ turn: z.uuid(), words: z.number().int().min(0).max(5000) }).optional(),
  practice: z.uuid().optional(),
  made: shownSchema.optional(),
});

/** The turns in one talk, or on one day. */
export const GET = withUser(async (request, user) => {
  const params = new URL(request.url).searchParams;
  const conversation = params.get("conversation");
  const day = params.get("day");
  let query = db().from("turns").select(TURN_FIELDS).eq("user_id", user.id).order("created_at").limit(200);
  if (isUuid(conversation)) query = query.eq("conversation_id", conversation);
  else if (day && /^\d{4}-\d{2}-\d{2}$/.test(day)) query = query.eq("local_day", day);
  else return Response.json({ error: "bad-request" }, { status: 400 });
  return Response.json(must(await query).map(toTurn));
});

export const POST = withUser(async (request, user) => {
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success || (parsed.data.text === "" && parsed.data.media.length === 0)) {
    return Response.json({ error: "bad-request" }, { status: 400 });
  }
  const body = parsed.data;
  const zone = validZone(body.zone);
  const { day, hour } = localMoment(zone);
  const profile: { voice: VoiceId; memory_enabled: boolean } = must(
    await db().from("users").upsert({ id: user.id, time_zone: zone }).select("voice, memory_enabled").single(),
  );

  // A retry of a turn that did get through: speak the saved reply again.
  const speakSaved = async (saved: NonNullable<Awaited<ReturnType<typeof findTurn>>>, send: (event: TurnEvent) => void) => {
    const voice = speaker(profile.voice, send, () => {});
    const { danger, country, reply } = saved.turn;
    if (danger) send({ type: "help", danger, country });
    voice.follow(JSON.stringify({ delivery: saved.delivery as Delivery, reply }), danger);
    await voice.finished();
    send({ type: "voice-end" });
    send({ type: "saved", turn: saved.turn });
  };
  const earlier = await findTurn(body.id, user.id);
  if (earlier) return stream((send) => speakSaved(earlier, send));

  const rows: MediaRow[] = must(
    await db()
      .from("media_assets")
      .select("id, kind, type, seconds, peaks, path")
      .eq("user_id", user.id)
      .eq("status", "ready")
      .is("turn_id", null)
      .in("id", body.media),
  );
  const media = body.media.map((id) => rows.find((row) => row.id === id));
  // A retry can arrive in the moment its first try is being saved, when the media is already taken.
  const working = must(await db().from("turn_claims").select("turn_id").eq("turn_id", body.id).eq("user_id", user.id)).length > 0;
  if (media.includes(undefined) && !working) return Response.json({ error: "bad-media" }, { status: 400 });

  const shown = (body.private && body.made) || [];
  const mine = shown.find((item): item is Creation & { block: Music } => item.id === body.practice && item.block.type === "music");
  // Nothing to hold it against is no reason not to listen to it.
  const practice = !body.practice ? null : body.private ? (mine ?? null) : await findPiece(body.practice, user.id);

  const claim: "go" | "wait" | "limit" = must(
    await db().rpc("claim_turn", {
      p_turn: body.id,
      p_user: user.id,
      p_network: networkOf(request),
      p_reserve: reserve(rows),
      p_limits: limits(),
    }),
  );
  if (claim === "limit") return Response.json({ error: "limit" }, { status: 429 });
  // A retry while the first try is still working: wait for its reply instead of paying twice.
  if (claim === "wait") return stream(async (send) => speakSaved(await waitForSaved(body.id, user.id), send));

  return stream((send) =>
    runTurn(
      {
        id: body.id,
        userId: user.id,
        conversationId: body.conversation,
        typed: body.text,
        media: media as MediaRow[],
        day,
        hour,
        country: countryOf(zone),
        voice: profile.voice,
        memoryOn: profile.memory_enabled && !body.private,
        isPrivate: body.private,
        practice,
        background: async () => {
          if (body.cut && !body.private) await markCut(user.id, body.conversation, body.cut);
          const [known, room] = await Promise.all([
            gatherBackground(user.id, body.conversation, body.text, zone, body.private ? (body.earlier ?? []) : null, profile.memory_enabled && !body.private, shown as Creation[]),
            roomToMake(user.id, networkOf(request)),
          ]);
          return { ...known, full: !room };
        },
      },
      send,
    ),
  );
});

/** Runs the work to the end even if the phone hangs up, so a retry finds the turn already saved. */
function stream(work: (send: (event: TurnEvent) => void) => Promise<void>): Response {
  const encoder = new TextEncoder();
  let open = true;
  let task: Promise<void> = Promise.resolve();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (event: TurnEvent) => {
        if (!open) return;
        controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
        if (event.type === "saved" || event.type === "error" || event.type === "cancelled") {
          open = false;
          controller.close();
        }
      };
      send({ type: "stage", stage: "understanding" });
      task = work(send).catch((error) => {
        console.error("turn", String(error));
        send({ type: "error", code: "failed" });
      });
    },
    cancel() {
      open = false;
    },
  });
  after(() => task);
  return new Response(body, {
    headers: { "content-type": "application/x-ndjson", "cache-control": "no-store", "x-accel-buffering": "no" },
  });
}

async function waitForSaved(id: string, userId: string) {
  for (let tries = 0; tries < 280; tries++) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    // Read the claim first: it only ends after the turn is saved or given up on.
    const claims = must(await db().from("turn_claims").select("turn_id").eq("turn_id", id));
    const saved = await findTurn(id, userId);
    if (saved) return saved;
    if (claims.length === 0) break;
  }
  throw new Error("the first try did not finish");
}
