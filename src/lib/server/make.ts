import "server-only";
import { clean, FILE_TYPES, type Block, type Creation } from "@/lib/blocks";
import { FAMILY_OF, type ActivityKind } from "@/lib/activities";
import { draw, make, makeFile, type Attachment, type Background, type Spent } from "@/lib/server/astra";
import { gatherBackground } from "@/lib/server/background";
import { claimFor, CREATION_FIELDS, toCreation, type CreationRow } from "@/lib/server/creations";
import { db, must } from "@/lib/server/db";
import { limits } from "@/lib/server/limits";
import { notesHeard } from "@/lib/server/run-turn";
import { findTurn, removeFiles } from "@/lib/server/turns";
import type { MakeRequest, Turn } from "@/lib/types";

const MOST_ITEMS = 3;
/** Held back before starting, and swapped for the real cost after. */
const RESERVE = 400_000;

/** Whether today's limits still leave enough to make something, so a reply does not promise what cannot be made. */
export const roomToMake = async (userId: string, network: string): Promise<boolean> =>
  must(await db().rpc("has_room", { p_user: userId, p_network: network, p_need: RESERVE, p_limits: limits() })) as unknown as boolean;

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
  const claim = must(await db().rpc("claim_turn", { p_turn: claimId, p_user: job.userId, p_network: job.network, p_reserve: RESERVE, p_limits: limits() }));
  if (claim === "wait") return "working";
  if (claim === "limit") return "limit";
  const spent: Spent[] = [];
  const onSpent = (item: Spent) => void spent.push(item);
  try {
    const background = await gatherBackground(job.userId, turn?.conversationId ?? job.turnId, "", job.zone, job.isPrivate?.earlier ?? null, job.memoryOn, job.isPrivate?.made);
    const photos = turn ? await photosOf(turn) : [];
    const heard = turn ? await heardIn(turn, job.userId) : null;
    const known = knownTo(turn ?? null, job.isPrivate?.brief ?? turn!.making!, background, heard);
    const { asked, items } = await make([...known.told, ...known.own], photos, onSpent);

    const given = { photos: photos.map((photo) => photo.id), text: known.told.filter(Boolean).join("\n") };
    const ready: { replaces: Creation | undefined; block: Block; file: { bytes: Buffer; mime: string } | null }[] = [];
    const work = items.slice(0, Math.min(MOST_ITEMS, Math.max(1, asked.length))).map(async ({ replaces, block: draft }) => {
      const checked = clean(draft, given);
      if ("problem" in checked) throw new Error(`${draft.type}: ${checked.problem}`);
      const file = await fileFor(checked.block, onSpent);
      const block: Block = file && checked.block.type === "file" ? { ...checked.block, mime: file.mime, bytes: file.bytes.length } : checked.block;
      return { replaces: replaces === null ? undefined : background.made[Math.round(replaces) - 1], block, file };
    });
    // One that fails does not take the others with it.
    for (const result of await Promise.allSettled(work)) {
      if (result.status === "fulfilled") ready.push(result.value);
      else console.error("make", String(result.reason));
    }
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
  } finally {
    const { error } = await db().rpc("end_turn", { p_turn: claimId, p_saved: false, p_spent: spent.reduce((sum, item) => sum + item.microUsd, 0) });
    if (error) console.error("end make", error.message);
    if (spent.length > 0) {
      const turnId = job.isPrivate ? null : job.turnId;
      const { error: ledger } = await db()
        .from("usage_ledger")
        .insert(spent.map((item) => ({ user_id: job.userId, turn_id: turnId, service: item.service, input_units: item.input, output_units: item.output, micro_usd: item.microUsd })));
      if (ledger) console.error("ledger", ledger.message);
    }
  }
}

const ending = (block: Block) => (block.type === "file" ? block.name.split(".")[1] : "png");

async function fileFor(block: Block, onSpent: (spent: Spent) => void): Promise<{ bytes: Buffer; mime: string } | null> {
  if (block.type === "picture") return { bytes: await draw(block.describe, onSpent), mime: "image/png" };
  if (block.type !== "file") return null;
  const bytes = await makeFile(block.name, block.task, onSpent);
  if (bytes.length === 0 || bytes.length > 15_000_000) throw new Error("a file of the wrong size came back");
  return { bytes, mime: FILE_TYPES[ending(block)] };
}

/** Speed and settings carry over. Answers, ticks and repeats belong to the old version. */
const carriedOver = ({ state: { tempo, serves } }: Creation) => ({ ...(tempo ? { tempo } : {}), ...(serves ? { serves } : {}) });

async function photosOf(turn: Turn): Promise<(Attachment & { id: string })[]> {
  const ids = turn.media.filter((item) => item.kind === "image").map((item) => item.id);
  if (ids.length === 0) return [];
  const rows = must(await db().from("media_assets").select("id, path, type").in("id", ids));
  return Promise.all(
    ids.map(async (id) => {
      const row = rows.find((item) => item.id === id)!;
      const blob = must(await db().storage.from("clips").download(row.path));
      return { id, kind: "image" as const, type: row.type as string, seconds: 0, bytes: Buffer.from(await blob.arrayBuffer()) };
    }),
  );
}

type Heard = { when: "this" | "earlier"; seconds: number; notes: { startMs: number; endMs: number; midi: number; level: number }[] };
const MOST_HEARD = 400;

/** Notes a program made out in the last music they recorded in this talk. Only for music: in speech they would mean nothing. */
async function heardIn(turn: Turn, userId: string): Promise<Heard | null> {
  type Row = { media_id: string; kind: ActivityKind; turn_id: string; media_assets: { path: string; kind: "audio" | "video"; seconds: number; analysis_runs: { artifacts: { notes?: Heard["notes"] } } | null } };
  const rows = must(
    await db()
      .from("activities")
      .select("media_id, kind, turn_id, turns!inner(conversation_id), media_assets!inner(path, kind, seconds, analysis_runs(artifacts))")
      .eq("user_id", userId)
      .eq("turns.conversation_id", turn.conversationId)
      .eq("excluded", false) // Left out means left out: not listened to again either.
      .in("kind", (Object.keys(FAMILY_OF) as ActivityKind[]).filter((kind) => FAMILY_OF[kind] === "music"))
      .neq("media_assets.kind", "image")
      .order("created_at", { ascending: false })
      .limit(1),
  ) as unknown as Row[];
  const row = rows[0];
  if (!row) return null;
  const when = row.turn_id === turn.id ? "this" : "earlier";
  const kept = row.media_assets.analysis_runs?.artifacts.notes;
  const notes = kept?.length ? kept : (await notesHeard(row.media_assets, 60_000, [], row.kind === "singing").then((found) => found.notes, (error) => (console.error("notes", String(error)), [])));
  return notes.length >= 3 ? { when, seconds: row.media_assets.seconds, notes: notes.slice(0, MOST_HEARD) } : null;
}

/** Everything it may use. `told` came from them, a source or measuring. `own` is what Lilt itself said or made. */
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
      `Notes the app heard in their ${heard.when === "this" ? "recording" : "earlier recording in this talk"}, estimated, ${heard.seconds.toFixed(1)} seconds long, as [pitch, start, length, loudness 0 to 1] in seconds:\n${JSON.stringify(heard.notes.map((note) => [note.midi, round(note.startMs), round(note.endMs - note.startMs), note.level]))}`,
    background.shown.length > 0 && `On their screen, made by you:\n${background.shown.join("\n")}`,
    // Whole, so a new version can keep what was not asked about.
    ...background.made.slice(0, 2).map((item, index) => `Number ${index + 1} in full: ${JSON.stringify(item.block)}`),
    `Your brief: ${brief}`,
  ];
  return { told, own };
}
