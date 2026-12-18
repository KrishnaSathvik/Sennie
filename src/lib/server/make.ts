import "server-only";
import { clean, FILE_TYPES, type Block, type Creation } from "@/lib/blocks";
import { FAMILY_OF, type ActivityKind } from "@/lib/activities";
import { draw, make, makeFile, type Attachment, type Background } from "@/lib/server/astra";
import { gatherBackground } from "@/lib/server/background";
import { claimFor, CREATION_FIELDS, toCreation, type CreationRow } from "@/lib/server/creations";
import { db, must } from "@/lib/server/db";
import { costOf, MAKE_MOST, OverLimit } from "@/lib/budget";
import { limits } from "@/lib/server/limits";
import { claim, settle, within, writeDown, type Means } from "@/lib/server/money";
import { notesHeard } from "@/lib/server/run-turn";
import { MEASURING } from "@/lib/server/worker";
import { findTurn, removeFiles } from "@/lib/server/turns";
import type { MakeRequest, Turn } from "@/lib/types";

const MOST_ITEMS = 3;
/** Everything together. The server stops any request at 300 seconds. */
const DEADLINE = 270_000;
/** Held back before starting: the least that is worth starting with. The real most is held back just before each call. */
const HOLD = costOf({ fixed: 9000, free: 6000, media: [], most: MAKE_MOST.at(-1)! });
/** What a message usually still costs after it begins. The rest of what it holds is given back. */
const USUAL = 100_000;

/** Whether today's money will still be enough to make something after this reply, so it does not promise what cannot be made. */
export const roomToMake = async (userId: string, network: string, held: number): Promise<boolean> =>
  must(await db().rpc("has_room", { p_user: userId, p_network: network, p_need: HOLD + Math.min(0, USUAL - held), p_limits: limits() })) as unknown as boolean;

export type Made = { made: Creation[] } | "limit" | "working" | "nothing";

type Job = {
  turnId: string;
  userId: string;
  network: string;
  zone: string;
  memoryOn: boolean;
  isPrivate: NonNullable<MakeRequest["private"]> | null;
};

/** Makes what a saved reply promised. Throws when it could not, and then it can be asked for again. */
export async function makeFor(job: Job): Promise<Made> {
  const turn = job.isPrivate ? null : (await findTurn(job.turnId, job.userId))?.turn;
  if (!job.isPrivate && !turn) return "nothing";
  if (turn && !turn.making) return turn.made.length > 0 ? { made: turn.made } : "nothing";

  // Counted against the same daily money limits as a turn, but not as a turn.
  const claimId = claimFor(job.turnId);
  const started = await claim({ id: claimId, userId: job.userId, network: job.network, work: "make", hold: HOLD });
  if (started.answer === "limit") return "limit";
  if (started.answer !== "go") return "working"; // Also when something else is going on. The phone asks again.
  const means: Means = { purse: started.purse, until: AbortSignal.timeout(DEADLINE) };
  try {
    // The talk as it was when they asked, not as it is now: a late or repeated try keeps to what it was asked for.
    const background = await gatherBackground(job.userId, turn?.conversationId ?? job.turnId, "", job.zone, job.isPrivate?.earlier ?? null, job.memoryOn, job.isPrivate?.made, undefined, turn?.createdAt);
    const photos = turn ? await photosOf(turn) : [];
    const heard = turn ? await heardIn(turn, job.userId, means.until) : null;
    const known = knownTo(turn ?? null, job.isPrivate?.brief ?? turn!.making!, background, heard);
    const { asked, items } = await make([...known.told, ...known.own], photos, means);

    const given = { photos: photos.map((photo) => photo.id), text: known.told.filter(Boolean).join("\n") };
    const ready: { replaces: Creation | undefined; block: Block; file: { bytes: Buffer; mime: string } | null }[] = [];
    const work = items.slice(0, Math.min(MOST_ITEMS, Math.max(1, asked.length))).map(async ({ replaces, block: draft }) => {
      const checked = clean(draft, given);
      if ("problem" in checked) throw new Error(`${draft.type}: ${checked.problem}`);
      const file = await fileFor(checked.block, means);
      const block: Block = file && checked.block.type === "file" ? { ...checked.block, mime: file.mime, bytes: file.bytes.length } : checked.block;
      return { replaces: replaces === null ? undefined : background.made[Math.round(replaces) - 1], block, file };
    });
    // One that fails does not take the others with it.
    let short = false;
    for (const result of await Promise.allSettled(work)) {
      if (result.status === "fulfilled") ready.push(result.value);
      else {
        short ||= result.reason instanceof OverLimit;
        console.error("make", String(result.reason));
      }
    }
    if (ready.length === 0 && short) return "limit";
    if (ready.length === 0) throw new Error("nothing usable was made");

    const rows = ready.map(({ replaces, block, file }, position) => {
      const id = crypto.randomUUID();
      const same = replaces?.block.type === block.type ? replaces : undefined;
      return {
        id, position, block, file, root: same?.root ?? id, version: same ? same.version + 1 : 1,
        // A new version keeps how they had it set, as far as that still fits.
        state: same ? carriedOver(same) : {},
        path: file && !job.isPrivate ? `${job.userId}/made-${id}.${ending(block)}` : null,
      };
    });
    if (job.isPrivate) {
      return {
        made: rows.map(({ id, block, file, root, version, state }) => ({
          id, turnId: job.turnId, block, state, root, version, file: file !== null, used: false, finished: false, tries: [],
          ...(file ? { data: `data:${file.mime};base64,${file.bytes.toString("base64")}` } : {}),
        })),
      };
    }
    const paths = rows.flatMap((row) => row.path ?? []);
    try {
      await Promise.all(rows.map(async ({ path, file }) => path && file && must(await db().storage.from("clips").upload(path, file.bytes, { contentType: file.mime }))));
      must(
        await db()
          .from("creations")
          .insert(rows.map(({ file, ...row }) => ({ ...row, mime: file?.mime ?? null, user_id: job.userId, turn_id: job.turnId })))
          .select("id"),
      );
    } catch (error) {
      await removeFiles(paths).catch(() => {});
      throw error;
    }
    must(await db().from("turns").update({ making: null }).eq("id", job.turnId).eq("user_id", job.userId).select("id"));
    const saved = must(await db().from("creations").select(CREATION_FIELDS).eq("turn_id", job.turnId).order("position")) as unknown as CreationRow[];
    return { made: saved.map(toCreation) };
  } catch (error) {
    if (error instanceof OverLimit) return "limit";
    throw error;
  } finally {
    await settle(claimId, means.purse, false);
    await writeDown(job.userId, job.isPrivate ? null : job.turnId, means.purse);
  }
}

const ending = (block: Block) => (block.type === "file" ? block.name.split(".")[1] : "png");

async function fileFor(block: Block, means: Means): Promise<{ bytes: Buffer; mime: string } | null> {
  if (block.type === "picture") return { bytes: await draw(block.describe, means), mime: "image/png" };
  if (block.type !== "file") return null;
  const bytes = await makeFile(block.name, block.task, means);
  if (bytes.length === 0 || bytes.length > 15_000_000) throw new Error("a file of the wrong size came back");
  return { bytes, mime: FILE_TYPES[ending(block)] };
}

/** Speed and settings carry over. Answers, ticks and repeats belong to the old version. */
const carriedOver = ({ state: { tempo, serves } }: Creation) => ({ ...(tempo ? { tempo } : {}), ...(serves ? { serves } : {}) });

async function photosOf(turn: Turn): Promise<(Attachment & { id: string })[]> {
  // Also the ones from earlier that this message was about. Every id here came from a turn of their own.
  const ids = [...turn.media.filter((item) => item.kind === "image").map((item) => item.id), ...turn.looked];
  if (ids.length === 0) return [];
  const rows = must(await db().from("media_assets").select("id, path, type").eq("kind", "image").in("id", ids));
  return Promise.all(
    rows.map(async (row) => {
      const id = row.id as string;
      const blob = must(await db().storage.from("clips").download(row.path));
      return { id, kind: "image" as const, type: row.type as string, seconds: 0, bytes: Buffer.from(await blob.arrayBuffer()) };
    }),
  );
}

type Heard = { when: "this" | "again"; seconds: number; notes: { startMs: number; endMs: number; midi: number; level: number }[] };
const MOST_HEARD = 400;

/**
 * Notes a program made out in music that came with the message that asked for this: recorded then, or chosen then to be heard
 * again. Never simply the latest one in the talk, which may be about something else. Only for music: in speech they mean nothing.
 */
async function heardIn(turn: Turn, userId: string, until: AbortSignal): Promise<Heard | null> {
  const ids = [...turn.media.filter((item) => item.kind !== "image").map((item) => item.id), ...turn.looked];
  if (ids.length === 0) return null;
  type Row = { media_id: string; kind: ActivityKind; turn_id: string; media_assets: { path: string; kind: "audio" | "video"; seconds: number; analysis_runs: { artifacts: { notes?: Heard["notes"] } } | null } };
  const rows = must(
    await db()
      .from("activities")
      .select("media_id, kind, turn_id, turns!inner(conversation_id), media_assets!inner(path, kind, seconds, analysis_runs(artifacts))")
      .eq("user_id", userId)
      .eq("turns.conversation_id", turn.conversationId)
      .in("media_id", ids)
      .eq("excluded", false) // Left out means left out: not listened to again either.
      .in("kind", (Object.keys(FAMILY_OF) as ActivityKind[]).filter((kind) => FAMILY_OF[kind] === "music"))
      .neq("media_assets.kind", "image")
      .order("created_at", { ascending: false })
      .limit(1),
  ) as unknown as Row[];
  const row = rows[0];
  if (!row) return null;
  const when = row.turn_id === turn.id ? "this" : "again";
  const kept = row.media_assets.analysis_runs?.artifacts.notes;
  const notes = kept?.length ? kept : (await notesHeard(row.media_assets, within(until, MEASURING), [], row.kind === "singing").then((found) => found.notes, (error) => (console.error("notes", String(error)), [])));
  return notes.length >= 3 ? { when, seconds: row.media_assets.seconds, notes: notes.slice(0, MOST_HEARD) } : null;
}

/** Everything it may use. `told` came from them, a source or measuring. `own` is what Sennie itself said or made. */
function knownTo(turn: Turn | null, brief: string, background: Background & { made: Creation[] }, heard: Heard | null) {
  const list = (title: string, lines: string[]) => lines.length > 0 && `${title}:\n- ${lines.join("\n- ")}`;
  const round = (ms: number) => Math.round(ms / 10) / 100;
  const told = [
    list("What you remember about them", background.memories),
    list("Goals they set", background.goals),
    background.earlier.length > 0 && `They said, oldest first:\n${background.earlier.map((item) => item.you).join("\n")}`,
    turn && turn.sources.length > 0 && list("Sources found", turn.sources.map((item) => `${item.title} (${item.publisher}): ${item.excerpt ?? ""}`)),
    turn?.written && turn.written.numbers.length > 0 && list("Measured", turn.written.numbers.map((item) => `${item.label}: ${item.value}${item.before ? `, ${item.before} before` : ""}`)),
  ];
  const own = [
    background.earlier.length > 0 && `You said, oldest first:\n${background.earlier.map((item) => item.lilt).join("\n")}`,
    turn && turn.heard.length > 0 && list("You noticed", turn.heard.map((item) => item.text)),
    heard &&
      `Notes the app heard in ${heard.when === "this" ? "the recording that came with what they asked" : "the earlier recording they chose to share again with what they asked"}, estimated, ${heard.seconds.toFixed(1)} seconds long, as [pitch, start, length, loudness 0 to 1] in seconds:\n${JSON.stringify(heard.notes.map((note) => [note.midi, round(note.startMs), round(note.endMs - note.startMs), note.level]))}`,
    background.shown.length > 0 && `On their screen, made by you:\n${background.shown.join("\n")}`,
    // Whole, so a new version can keep what was not asked about.
    ...background.made.slice(0, 2).map((item, index) => `Number ${index + 1} in full: ${JSON.stringify(item.block)}`),
    `Your brief: ${brief}`,
  ];
  return { told, own };
}
