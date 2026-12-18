import "server-only";
import { createHmac } from "node:crypto";
import { db, must } from "@/lib/server/db";
import { goalNumbers, noteWords, sameGoal, sameNote } from "@/lib/same-note";
import type { Memory, MemoryKind } from "@/lib/types";

export const MEMORY_FIELDS = "id, kind, content, enabled, created_at, source_turn_id";

export function toMemory(value: unknown): Memory {
  const row = value as { id: string; kind: Memory["kind"]; content: string; enabled: boolean; created_at: string; source_turn_id: string | null };
  return { id: row.id, kind: row.kind, content: row.content, enabled: row.enabled, createdAt: row.created_at, turnId: row.source_turn_id };
}

/** The words of a note, unreadable without our own key. */
const scramble = (text: string) => createHmac("sha256", process.env.SUPABASE_SECRET_KEY!).update(text).digest("base64url").slice(0, 22);
const hashed = (content: string) => noteWords(content).map((word) => scramble(`note ${word}`));
/** Kept beside the notes, but never taken for one: the same words come out differently. The first one stands for its numbers. */
const hashedGoal = (content: string) => [scramble(`goal numbers ${goalNumbers(content)}`), ...noteWords(content).map((word) => scramble(`goal ${word}`))];
const isSameGoal = ([numbers, ...words]: string[], [others, ...rest]: string[]) => numbers === others && sameGoal(words, rest);

/** Keeps a deleted note from being learned again, and the talk it came from from being brought up by itself. */
export async function forget(userId: string, { content, turnId }: { content: string; turnId: string | null }): Promise<void> {
  const words = hashed(content);
  if (words.length > 0) must(await db().from("forgotten_notes").insert({ user_id: userId, words }).select("id"));
  if (turnId) must(await db().from("turns").update({ let_be: true }).eq("id", turnId).eq("user_id", userId).select("id"));
}

type Note = { kind: MemoryKind; content: string; asked: boolean };

/** Which of these may be kept. What they deleted or switched off only comes back when they ask for it. */
export async function worthKeeping<T extends Note>(userId: string, notes: T[]): Promise<T[]> {
  if (notes.length === 0) return notes;
  const gone = must(await db().from("forgotten_notes").select("id, words").eq("user_id", userId).order("created_at", { ascending: false }).limit(1000)) as { id: string; words: string[] }[];
  const off = must(await db().from("memories").select("content").eq("user_id", userId).eq("enabled", false).limit(500)) as { content: string }[];
  const back: string[] = [];
  const kept = notes.filter((note) => {
    const words = hashed(note.content);
    const matching = gone.filter((item) => sameNote(words, item.words));
    if (note.asked) back.push(...matching.map((item) => item.id));
    return note.asked || (matching.length === 0 && !off.some((item) => sameNote(noteWords(note.content), noteWords(item.content))));
  });
  if (back.length > 0) must(await db().from("forgotten_notes").delete().eq("user_id", userId).in("id", back).select("id"));
  return kept;
}

/** A goal they said no to, or took away, is not suggested again. The goal itself is gone. */
export async function declineGoal(userId: string, content: string): Promise<void> {
  const words = hashedGoal(content);
  if (words.length > 1) must(await db().from("forgotten_notes").insert({ user_id: userId, words }).select("id"));
}

/** Which of these were never suggested, accepted, reached or turned down before, whatever words it was in. */
export async function newGoals<T extends { content: string }>(userId: string, goals: T[]): Promise<T[]> {
  if (goals.length === 0) return goals;
  const known = must(await db().from("goals").select("content").eq("user_id", userId).limit(1000)) as { content: string }[];
  const gone = must(await db().from("forgotten_notes").select("words").eq("user_id", userId).order("created_at", { ascending: false }).limit(1000)) as { words: string[] }[];
  const all = [...known.map((item) => hashedGoal(item.content)), ...gone.map((item) => item.words)];
  return goals.filter((goal) => {
    const words = hashedGoal(goal.content);
    if (all.some((other) => isSameGoal(words, other))) return false;
    all.push(words);
    return true;
  });
}
