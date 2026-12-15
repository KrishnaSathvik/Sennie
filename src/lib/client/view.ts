"use client";

/** The two ways to be in one conversation. The last one chosen is remembered in this browser, and so is whether Lilt speaks in each. */
export type View = "voice" | "chat";

const VIEW = "lilt-view";
const SOUND = "lilt-sound";

export const lastView = (): View => (localStorage.getItem(VIEW) === "chat" ? "chat" : "voice");
export const rememberView = (view: View) => localStorage.setItem(VIEW, view);

export type Sound = Record<View, boolean>;
export function lastSound(): Sound {
  try {
    return { voice: true, chat: false, ...JSON.parse(localStorage.getItem(SOUND) ?? "{}") };
  } catch {
    return { voice: true, chat: false };
  }
}
export const rememberSound = (sound: Sound) => localStorage.setItem(SOUND, JSON.stringify(sound));
