"use client";

/** What to ask before they go somewhere else, when going would cost them something. */
export type Question = { title: string; text: string; yes: string; no: string; onYes?: () => void };

let ask: (() => Question | null) | null = null;

export function guard(question: () => Question | null): () => void {
  ask = question;
  return () => {
    if (ask === question) ask = null;
  };
}
export const beforeLeaving = () => ask?.() ?? null;
