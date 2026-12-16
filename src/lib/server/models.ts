/** The models in use. Every call takes its name from here, and so does what Sennie says about itself. */
export const MODELS = {
  /** Understands what was sent, works things out, writes every reply and makes things. */
  astra: "gpt-6.3-astra",
  /** Talks in a live call. */
  live: "gpt-live-1.1",
  /** Reads a written reply aloud. */
  voice: "gpt-realtime-2.1-mini",
  /** Draws pictures. */
  picture: "gpt-image-2.6-flare",
  /** Only watches the words of a call for danger. */
  watcher: "gpt-5.6-luna",
} as const;

/** For requests that are mostly one person's own words: nothing is marked, so nothing of them is written to OpenAI's cache. Left out, it would be. */
export const UNCACHED = { mode: "explicit" };
