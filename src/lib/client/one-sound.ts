"use client";

import { useSyncExternalStore } from "react";

/**
 * Only one thing on this page sounds at a time, and nothing sounds into an open microphone. Whatever starts says here
 * how to stop it, and whatever sounded before is stopped. Single notes someone taps themselves are left alone.
 */
let stopIt: (() => void) | null = null;
let microphones = 0;
const listeners = new Set<() => void>();
const tell = () => listeners.forEach((each) => each());

/** Hears each time something starts to sound, stops, or a microphone opens or closes. */
export function onSound(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** Something on this page is being recorded. */
export const micOpen = () => microphones > 0;
export const useMicOpen = () => useSyncExternalStore(onSound, micOpen, () => false);

/** Stops what is sounding and takes its place. Says false, and stops nothing, while something is being recorded. */
export function takeFloor(stop: () => void): boolean {
  if (microphones > 0) return false;
  const before = stopIt;
  stopIt = stop;
  if (before && before !== stop) before();
  tell();
  return true;
}

/** Stops whatever is sounding. */
export function silence(): void {
  const before = stopIt;
  stopIt = null;
  before?.();
}

/** Quiet from now on, until what this returns is called. */
export function holdQuiet(): () => void {
  silence();
  microphones++;
  tell();
  let held = true;
  return () => {
    if (!held) return;
    held = false;
    microphones--;
    tell();
  };
}
