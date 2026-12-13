import { createHmac } from "node:crypto";
import { after } from "next/server";
import { addDays, localMoment, validZone } from "@/lib/dates";
import { firstSentence, readStringField } from "@/lib/reply-stream";
import { hear, rewriteMemory, speak, type Background, type Delivery } from "@/lib/server/astra";
import { db, isUuid, must, withUser } from "@/lib/server/db";
import type { Turn, TurnEvent, VoiceId } from "@/lib/types";

export const maxDuration = 120;

const MAX_BYTES = 4_200_000; // Vercel refuses request bodies over 4.5 MB.
const MAX_SECONDS = 300;
const PERSON_LIMIT = Number(process.env.LILT_DAILY_TURNS ?? 20);
// Roomy, because phones on one carrier or one office can share an address.
const NETWORK_LIMIT = Number(process.env.LILT_NETWORK_DAILY_TURNS ?? 100);
const APP_LIMIT = Number(process.env.LILT_APP_DAILY_TURNS ?? 2000);
const REMEMBER_EVERY = 4;

type Saved = { id: string; conversation_id: string; created_at: string; transcript: string; reply: string; delivery: Delivery; crisis: boolean };
const SAVED = "id, conversation_id, created_at, transcript, reply, delivery, crisis";

const toTurn = (row: Saved): Turn => ({
  id: row.id,
  conversationId: row.conversation_id,
  createdAt: row.created_at,
  transcript: row.transcript,
  reply: row.reply,
  crisis: row.crisis,
});

export const POST = withUser(async (request, user) => {
  const form = await request.formData().catch(() => null);
  const clip = form?.get("clip");
  const id = form?.get("id");
  const conversationId = form?.get("conversation");
  const seconds = Number(form?.get("seconds"));
  const type = clip instanceof File ? clip.type.split(";")[0] : "";
  if (
    !(clip instanceof File) ||
    !["audio/webm", "audio/mp4"].includes(type) ||
    clip.size === 0 ||
    clip.size > MAX_BYTES ||
    !isUuid(id) ||
    !isUuid(conversationId) ||
    !(seconds > 0 && seconds <= MAX_SECONDS + 5)
  ) {
    return Response.json({ error: "bad-clip" }, { status: 400 });
  }

  const zone = validZone(form?.get("zone"));
  const { day, hour } = localMoment(zone);
  const profile: { voice: VoiceId } = must(
    await db().from("users").upsert({ id: user.id, time_zone: zone }).select("voice").single(),
  );

  // A retry of a turn that did get through: speak the saved reply again.
  const speakSaved = async (saved: Saved, send: (event: TurnEvent) => void) => {
    send({ type: "voice", audio: await speak(saved.reply, profile.voice, saved.delivery) });
    send({ type: "voice-end" });
    send({ type: "saved", turn: toTurn(saved) });
  };
  const earlier = await findSaved(id, user.id);
  if (earlier) return stream((send) => speakSaved(earlier, send));

  const claim: "go" | "wait" | "limit" = must(
    await db().rpc("claim_turn", {
      p_turn: id,
      p_user: user.id,
      p_network: networkOf(request),
      p_limit: PERSON_LIMIT,
      p_network_limit: NETWORK_LIMIT,
      p_app_limit: APP_LIMIT,
    }),
  );
  if (claim === "limit") return Response.json({ error: "limit" }, { status: 429 });
  // A retry while the first try is still working: wait for its reply instead of asking Astra again.
  if (claim === "wait") return stream(async (send) => speakSaved(await waitForSaved(id, user.id), send));

  const bytes = Buffer.from(await clip.arrayBuffer());
  const path = `${user.id}/${id}.${type === "audio/mp4" ? "m4a" : "webm"}`;

  return stream(async (send) => {
    const upload = db().storage.from("clips").upload(path, bytes, { contentType: type, upsert: true });
    try {
      const background = await gatherBackground(user.id, conversationId, zone);

      const voices: Promise<void>[] = [];
      let spoken = "";
      const say = (words: string, delivery: Delivery) => {
        spoken += words;
        const ready = speak(words.trim(), profile.voice, delivery);
        // Keep order: each part waits for the one before it.
        voices.push(Promise.all([ready, voices.at(-1)]).then(([audio]) => send({ type: "voice", audio })));
        voices.at(-1)!.catch(() => {}); // Reported by the await below.
      };

      const heard = await hear({ bytes, type }, background, (json) => {
        const reply = readStringField(json, "reply");
        if (!reply || spoken.length === reply.value.length) return;
        // First sentence as soon as it is whole, then the rest as soon as the reply is, before the tone read arrives.
        const words = reply.done ? reply.value.slice(spoken.length) : spoken ? null : firstSentence(reply.value);
        if (words?.trim()) say(words, (readStringField(json, "delivery")?.value ?? "even") as Delivery);
      });
      if (!spoken) throw new Error("Astra wrote no reply");

      const save = async () => {
        must(await upload);
        const { error } = await db().rpc("save_turn", {
          p_turn: {
            id,
            conversation_id: conversationId,
            user_id: user.id,
            local_day: day,
            local_hour: hour,
            clip_path: path,
            clip_type: type,
            seconds: Math.min(seconds, MAX_SECONDS),
            transcript: heard.transcript,
            reply: heard.reply,
            delivery: heard.delivery,
            crisis: heard.crisis,
            memory_notes: heard.memory_notes,
          },
          p_tone: {
            turn_id: id,
            lightness: heard.tone.lightness,
            energy: heard.tone.energy,
            pace: heard.tone.pace,
            signals: heard.tone.signals,
            shift_at_seconds: heard.tone.shift?.at_seconds ?? null,
            shift_note: heard.tone.shift?.note ?? null,
            mismatch_quote: heard.tone.mismatch?.quote ?? null,
            mismatch_note: heard.tone.mismatch?.note ?? null,
            mismatch_at_seconds: heard.tone.mismatch?.at_seconds ?? null,
          },
          p_topics: heard.topics.map((topic) => ({ turn_id: id, name: topic.name.trim(), effect: topic.effect })),
        });
        if (error) throw new Error(error.message);
        return findSaved(id, user.id);
      };

      const [saved] = await Promise.all([save(), Promise.all(voices).then(() => send({ type: "voice-end" }))]);
      await endClaim(id, true);
      send({ type: "saved", turn: toTurn(saved!) });
    } catch (error) {
      const kept = await findSaved(id, user.id).catch(() => null);
      if (!kept) {
        // Nothing was saved, so do not count it or keep the recording.
        await upload;
        await db().storage.from("clips").remove([path]);
      }
      // Last, so a retry cannot upload its clip and then have it removed here.
      await endClaim(id, kept !== null);
      throw error;
    }
    await remember(user.id).catch((error) => console.error("memory", String(error)));
  });
});

async function endClaim(id: string, saved: boolean): Promise<void> {
  const { error } = await db().rpc("end_turn", { p_turn: id, p_saved: saved });
  if (error) console.error("end turn", error.message); // It goes stale by itself.
}

async function waitForSaved(id: string, userId: string): Promise<Saved> {
  for (let tries = 0; tries < 80; tries++) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    // Read the claim first: it only ends after the turn is saved or given up on.
    const { data: claim, error } = await db().from("turn_claims").select("turn_id").eq("turn_id", id).maybeSingle();
    if (error) throw new Error(error.message);
    const saved = await findSaved(id, userId);
    if (saved) return saved;
    if (!claim) break;
  }
  throw new Error("the first try did not finish");
}

/** A keyed hash of today's date and the caller's address. Vercel sets x-real-ip itself, so it cannot be faked there. */
function networkOf(request: Request): string {
  const day = new Date().toISOString().slice(0, 10);
  return createHmac("sha256", process.env.SUPABASE_SECRET_KEY!)
    .update(`${day} ${request.headers.get("x-real-ip") ?? "unknown"}`)
    .digest("hex");
}

async function findSaved(id: string, userId: string): Promise<Saved | null> {
  const { data, error } = await db().from("turns").select(SAVED).eq("id", id).eq("user_id", userId).maybeSingle();
  if (error) throw new Error(error.message);
  return data;
}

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
        if (event.type === "saved" || event.type === "error") {
          open = false;
          controller.close();
        }
      };
      send({ type: "heard" });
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

async function unmerged(userId: string) {
  const { data: memory, error } = await db().from("memory").select("summary, updated_at").eq("user_id", userId).maybeSingle();
  if (error) throw new Error(error.message);
  const turns: { created_at: string; memory_notes: string[] }[] = must(
    await db()
      .from("turns")
      .select("created_at, memory_notes")
      .eq("user_id", userId)
      .gt("created_at", memory?.updated_at ?? "-infinity")
      .order("created_at", { ascending: false })
      .limit(100),
  );
  turns.reverse();
  return { summary: (memory?.summary as string) ?? "", turns, notes: turns.flatMap((turn) => turn.memory_notes) };
}

async function gatherBackground(userId: string, conversationId: string, zone: string): Promise<Background> {
  const since = addDays(localMoment(zone).day, -60);
  const [memory, recent, topics] = await Promise.all([
    unmerged(userId),
    db()
      .from("turns")
      .select("transcript, reply")
      .eq("user_id", userId)
      .eq("conversation_id", conversationId)
      .order("created_at", { ascending: false })
      .limit(6),
    db()
      .from("turn_topics")
      .select("name, turns!inner(user_id, local_day)")
      .eq("turns.user_id", userId)
      .gte("turns.local_day", since)
      .limit(200),
  ]);
  return {
    memory: memory.summary,
    notes: memory.notes,
    recent: must(recent).reverse(),
    topics: [...new Set(must(topics).map((topic) => topic.name as string))].slice(0, 40),
    when: new Intl.DateTimeFormat("en-US", { timeZone: zone, dateStyle: "full", timeStyle: "short" }).format(new Date()),
  };
}

async function remember(userId: string): Promise<void> {
  const { summary, turns, notes } = await unmerged(userId);
  if (turns.length < REMEMBER_EVERY || notes.length === 0) return;
  const { error } = await db()
    .from("memory")
    .upsert({ user_id: userId, summary: await rewriteMemory(summary, notes), updated_at: turns.at(-1)!.created_at });
  if (error) throw new Error(error.message);
}
