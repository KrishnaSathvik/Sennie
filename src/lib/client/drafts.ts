"use client";

import type { Draft } from "@/lib/client/media-file";
import type { Media, Turn } from "@/lib/types";

/**
 * What is not sent yet, and where it waits. Everything waits in this page's memory. The words of a normal conversation
 * also wait in this tab, so that they survive a refresh. Nothing of a private conversation is ever written down.
 */
export type Unsent = {
  text: string;
  media: Draft[];
  /** Shared earlier in this conversation, to be looked at again. */
  look: Media[];
  /** Which of the recordings are tries, and at what. */
  tries: Record<string, string>;
};

export const NOTHING: Unsent = { text: "", media: [], look: [], tries: {} };
export const PRIVATE = "private";
export const NEW = "new";

const WORDS = "lilt-words";
const SENT = "lilt-sent";
const HAD = "lilt-private-talk";
/** How many files waited, never the files: they live only in the page, so a refresh loses them, and then this says so. */
const FILES = "lilt-files";
const memory = new Map<string, Unsent>();

function tab<T>(name: string): Record<string, T> {
  try {
    return JSON.parse(sessionStorage.getItem(name) ?? "{}");
  } catch {
    return {};
  }
}
function keep<T>(name: string, place: string, value: T | undefined) {
  const { [place]: _, ...rest } = tab<T>(name);
  const all = value === undefined ? rest : { ...rest, [place]: value };
  try {
    if (Object.keys(all).length > 0) sessionStorage.setItem(name, JSON.stringify(all));
    else sessionStorage.removeItem(name);
  } catch {} // No room, or not allowed: it still waits in memory.
}

export const isEmpty = (unsent: Unsent) => !unsent.text.trim() && unsent.media.length === 0 && unsent.look.length === 0;

export const load = (place: string): Unsent => memory.get(place) ?? { ...NOTHING, text: place === PRIVATE ? "" : (tab<string>(WORDS)[place] ?? "") };

export function save(place: string, unsent: Unsent) {
  if (isEmpty(unsent)) memory.delete(place);
  else memory.set(place, unsent);
  if (place !== PRIVATE) keep(WORDS, place, unsent.text.trim() ? unsent.text : undefined);
  if (place !== PRIVATE) keep(FILES, place, unsent.media.length > 0 ? unsent.media.length : undefined);
}

/** How many files a refresh took away here. Read when the page starts: the next save forgets the number, so it is said once. */
export const filesLost = (place: string): number => (place === PRIVATE || memory.has(place) ? 0 : (tab<number>(FILES)[place] ?? 0));

/** Puts something that came back together with what was begun since. Nothing is dropped, even when it is then too much for one message. */
export const together = (back: Partial<Unsent>, now: Unsent): Unsent => ({
  text: [back.text, now.text].filter((part) => part?.trim()).join("\n"),
  media: [...(back.media ?? []), ...now.media],
  look: [...(back.look ?? []).filter((item) => !now.look.some((other) => other.id === item.id)), ...now.look],
  tries: { ...back.tries, ...now.tries },
});

export const park = (place: string, back: Partial<Unsent>) => save(place, together(back, load(place)));

/** A message that was on its way when the page went. Only ever of a normal conversation. The files are here only if the page itself was not reloaded. */
export type Sent = { id: string; text: string; files: number; unsent?: Unsent };
const onItsWay = new Map<string, Sent>();
export const sentFrom = (conversation: string): Sent | null => onItsWay.get(conversation) ?? tab<Sent>(SENT)[conversation] ?? null;
/** It was answered or taken back. A later message from the same conversation stays noted. */
export const noteDone = (conversation: string, id: string) => void (sentFrom(conversation)?.id === id && noteSent(conversation, null));
export function noteSent(conversation: string, sent: Sent | null) {
  if (sent) onItsWay.set(conversation, sent);
  else onItsWay.delete(conversation);
  keep(SENT, conversation, sent ? { id: sent.id, text: sent.text, files: sent.files } : undefined);
}

/** The private conversation, for as long as this page stays open. Looking at another page does not end it. */
export type PrivateTalk = { id: string; turns: Turn[]; cuts: Map<string, number>; /** The files it showed. */ urls: Map<string, string> };
let privateTalk: PrivateTalk | null = null;
export const privateNow = () => privateTalk;
export function keepPrivate(talk: PrivateTalk) {
  privateTalk = talk;
  try {
    sessionStorage.setItem(HAD, "yes"); // That there was one, never what was in it.
  } catch {}
}
export function endPrivate() {
  for (const item of [...(memory.get(PRIVATE)?.media ?? [])]) URL.revokeObjectURL(item.url);
  privateTalk = null;
  memory.delete(PRIVATE);
  sessionStorage.removeItem(HAD);
}
/** True once, after a refresh ended one. */
export const endedByRefresh = () => !privateTalk && sessionStorage.getItem(HAD) === "yes";

/** It has been said. */
export const noteEnded = () => void (privateTalk || sessionStorage.removeItem(HAD));

/** Their account is gone or they signed out, so nothing of it stays here either. */
export function forget() {
  memory.clear();
  onItsWay.clear();
  endPrivate();
  for (const name of [WORDS, SENT, FILES]) sessionStorage.removeItem(name);
}
