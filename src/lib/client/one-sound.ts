"use client";

/**
 * Only one thing on this page sounds at a time, and nothing sounds into an open microphone. Whatever starts says here
 * how to stop it, and whatever sounded before is stopped. Single notes someone taps themselves are left alone.
 */
let stopIt: (() => void) | null = null;
let microphones = 0;

/** Stops what is sounding and takes its place. Says false, and stops nothing, while something is being recorded. */
export function takeFloor(stop: () => void): boolean {
  if (microphones > 0) return false;
  const before = stopIt;
  stopIt = stop;
  if (before && before !== stop) before();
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
  let held = true;
  return () => {
    if (held) microphones--;
    held = false;
  };
}
