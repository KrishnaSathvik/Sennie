import "server-only";
import { db, must } from "@/lib/server/db";
import type { ActivityKind } from "@/lib/activities";
import { CREATION_FIELDS, toCreation, type CreationRow } from "@/lib/server/creations";
import type { Media, Source, Turn, Written } from "@/lib/types";

/** Everything needed to show a turn, in one query. */
export const TURN_FIELDS = `id, conversation_id, created_at, request_text, transcript, reply, delivery, crisis, danger, country, written, making, looked,
  media_assets!media_assets_turn_id_fkey(id, kind, type, seconds, peaks, created_at),
  observations(media_id, description, start_ms, end_ms, uncertainty, created_at),
  activities(id, kind, label, title, media_id, start_ms, end_ms, excluded, projects(name), practice_targets(name)),
  research_runs(research_sources(id, url, title, publisher, excerpt, saved)),
  creations(${CREATION_FIELDS}),
  feedback(helpful)`;

type Row = {
  id: string;
  conversation_id: string;
  created_at: string;
  request_text: string;
  transcript: string;
  reply: string;
  delivery: string;
  crisis: boolean;
  danger: Turn["danger"];
  country: string | null;
  written: Written | null;
  making: string | null;
  looked: string[];
  creations: CreationRow[];
  media_assets: (Media & { created_at: string })[];
  observations: { media_id: string | null; description: string; start_ms: number | null; end_ms: number | null; uncertainty: string | null }[];
  activities: {
    id: string;
    kind: ActivityKind;
    label: string | null;
    title: string;
    media_id: string | null;
    start_ms: number | null;
    end_ms: number | null;
    excluded: boolean;
    projects: { name: string } | null;
    practice_targets: { name: string } | null;
  }[];
  research_runs: { research_sources: Source[] }[];
  feedback: { helpful: boolean } | null;
};

/** The client is untyped, so it cannot know the shape of TURN_FIELDS. */
export function toTurn(value: unknown): Turn {
  const row = value as Row;
  return {
    id: row.id,
    conversationId: row.conversation_id,
    createdAt: row.created_at,
    request: row.request_text,
    transcript: row.transcript,
    reply: row.reply,
    written: row.written,
    crisis: row.crisis,
    danger: row.danger,
    country: row.country,
    media: [...row.media_assets]
      .sort((a, b) => a.created_at.localeCompare(b.created_at))
      .map(({ id, kind, type, seconds, peaks }) => ({ id, kind, type, seconds, peaks })),
    heard: [...row.observations]
      .sort((a, b) => (a.start_ms ?? 0) - (b.start_ms ?? 0))
      .map((item) => ({
        text: item.description,
        mediaId: item.media_id,
        startMs: item.start_ms,
        endMs: item.end_ms,
        uncertainty: item.uncertainty,
      })),
    activities: [...row.activities]
      .sort((a, b) => (a.start_ms ?? 0) - (b.start_ms ?? 0))
      .map((item) => ({
        id: item.id,
        kind: item.kind,
        label: item.label,
        title: item.title,
        mediaId: item.media_id,
        startMs: item.start_ms,
        endMs: item.end_ms,
        project: item.projects?.name ?? null,
        target: item.practice_targets?.name ?? null,
        excluded: item.excluded,
      })),
    sources: row.research_runs.flatMap((run) => run.research_sources),
    helpful: row.feedback?.helpful ?? null,
    made: [...row.creations].sort((a, b) => a.position - b.position).map(toCreation),
    making: row.making,
    looked: row.looked,
  };
}

export async function findTurn(id: string, userId: string): Promise<{ turn: Turn; delivery: string } | null> {
  const { data, error } = await db().from("turns").select(TURN_FIELDS).eq("id", id).eq("user_id", userId).maybeSingle();
  if (error) throw new Error(error.message);
  return data && { turn: toTurn(data), delivery: (data as unknown as Row).delivery };
}

/** Deletes turns with their recordings and everything made from them. Files go first: rows are how we find them. */
export async function deleteTurns(userId: string, ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const media = must(await db().from("media_assets").select("path").eq("user_id", userId).in("turn_id", ids));
  const made = must(await db().from("creations").select("path").eq("user_id", userId).in("turn_id", ids).not("path", "is", null));
  await removeFiles([...media, ...made].map((item) => item.path as string));
  must(await db().from("turns").delete().eq("user_id", userId).in("id", ids).select("id"));
  const { error } = await db().rpc("tidy_user", { p_user: userId });
  if (error) throw new Error(error.message);
}

export async function removeFiles(paths: string[]): Promise<void> {
  for (let at = 0; at < paths.length; at += 100) must(await db().storage.from("clips").remove(paths.slice(at, at + 100)));
}

/** Every file that belongs to them by its row, wherever it lies. Not their folder: what moved to another account can still be in there. */
export async function removeFilesOf(userId: string): Promise<void> {
  for (;;) {
    const rows = must(await db().from("media_assets").select("id, path").eq("user_id", userId).limit(100));
    if (rows.length === 0) break;
    await removeFiles(rows.map((row) => row.path));
    must(await db().from("media_assets").delete().in("id", rows.map((row) => row.id)).select("id"));
  }
  for (;;) {
    const rows = must(await db().from("creations").select("id, path").eq("user_id", userId).not("path", "is", null).limit(100));
    if (rows.length === 0) break;
    await removeFiles(rows.map((row) => row.path));
    must(await db().from("creations").delete().in("id", rows.map((row) => row.id)).select("id"));
  }
}
