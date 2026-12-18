import type { ActivityKind } from "./activities.ts";
import type { Creation, State, Try } from "./blocks.ts";
import type { Danger } from "./help.ts";

export type VoiceId = "calm" | "playful" | "neutral";
export type MediaKind = "audio" | "video" | "image";

export type Media = {
  id: string;
  kind: MediaKind;
  type: string;
  seconds: number;
  /** Loudness 0 to 1, at most 60 steps. Empty for images and for files whose sound is not measured yet. */
  peaks: number[];
};

export type Observation = { text: string; mediaId: string | null; startMs: number | null; endMs: number | null; uncertainty: string | null };
export type Source = { id: string; url: string; title: string; publisher: string; excerpt: string | null; saved: boolean };

export type Activity = {
  id: string;
  kind: ActivityKind;
  /** What it is called when the kind is broader than what they did, such as "Beatboxing". Any words, not a list. */
  label: string | null;
  title: string;
  mediaId: string | null;
  startMs: number | null;
  endMs: number | null;
  project: string | null;
  /** The piece, song or exercise. Only the same one is ever compared. */
  target: string | null;
  excluded: boolean;
};

/** What is easier to read than to hear. The numbers come from measuring, never from a model. */
export type Written = {
  title: string | null;
  items: string[];
  numbers: { label: string; value: string; before: string | null; rough: boolean }[];
};

export type Turn = {
  id: string;
  conversationId: string;
  createdAt: string;
  /** What they typed. */
  request: string;
  /** What they said out loud. */
  transcript: string;
  reply: string;
  written: Written | null;
  crisis: boolean;
  /** Which danger, and where they are, so that the right help is shown. */
  danger: Danger | null;
  country: string | null;
  media: Media[];
  /** Things from earlier in the talk that Sennie looked at once more for this reply. */
  looked: string[];
  heard: Observation[];
  activities: Activity[];
  sources: Source[];
  helpful: boolean | null;
  /** Things to play, try or keep that came with this reply. */
  made: Creation[];
  /** What is still to be made, in Sennie's own words. Asking POST /api/turns/:id/make makes it. */
  making: string | null;
  /** Only right after a reply: something already on the screen that was set differently. */
  adjusted?: { id: string; state: State };
  /** This recording was a try at something on the screen, and how it went. */
  tried?: { id: string; result: Try };
};

export type ConversationSummary = { id: string; title: string; createdAt: string };

export type TurnRequest = {
  id: string;
  conversation: string;
  text: string;
  media: string[];
  /** Sent earlier in this talk, to be looked at again. Only where the server kept them, so never in a private talk. */
  look?: string[];
  /** False when they only want to read the reply. Then no speech is made. */
  speak?: boolean;
  zone: string;
  /** Nothing is kept: no history, memory or patterns, and the recording is deleted after the reply. */
  private: boolean;
  /** Only for private talks, which the server cannot look up. */
  earlier?: { you: string; lilt: string }[];
  /** Only for private talks: a few older messages from its own screen that still matter. */
  before?: { you: string; lilt: string }[];
  /** The reply they cut in on, and how many of its words had been played. */
  cut?: { turn: string; words: number };
  /** The recording is a try at this, one of the things Sennie made. */
  practice?: string;
  /** Which of the recordings is the try at it. */
  tried?: string;
  /** Only for private talks: what is on the screen, newest last. */
  made?: Creation[];
};

/** POST /api/turns/:id/say. The body is only for private talks, which the server cannot look up. */
export type SayRequest = { private?: { text: string; careful: boolean } };

/** POST /api/turns/:id/make. The body is only for private talks, which the server cannot look up. */
export type MakeRequest = { private?: { brief: string; earlier: { you: string; lilt: string }[]; made: Creation[] } };

/** One line of the POST /api/turns response body (newline-delimited JSON). */
export type TurnEvent =
  | { type: "stage"; stage: "understanding" | "researching" | "opening" | "recalling" | "comparing" | "measuring" | "thinking" }
  /** What Sennie noticed, before it replies. */
  | { type: "heard"; notes: string[] }
  /** They may be in danger. Comes before the first spoken word, so the numbers are there while Sennie talks. */
  | { type: "help"; danger: Danger; country: string | null }
  /** The next words of the reply, the moment they are ready, for reading. The same words come again with their sound. */
  | { type: "text"; text: string }
  /** One spoken piece (base64 WAV) and its words, for captions. Without sound when the voice failed: then it is read. */
  | { type: "voice"; audio: string | null; text: string }
  | { type: "voice-end" }
  /** Last line on success. In a private talk the turn is real but was not stored. */
  | { type: "saved"; turn: Turn }
  | { type: "cancelled" }
  /** "limit": today's money ran out on the way. Nothing was saved. */
  | { type: "error"; code: "failed" | "limit" };

/** POST /api/live. Opens a call, or goes on with one when the server says it is time to ask again. */
export type CallRequest = Pick<TurnRequest, "conversation" | "zone" | "private" | "earlier" | "before" | "made"> & ({ offer: string } | { pass: string; sound?: string });

/** One line of the POST /api/live response body. What is said in the call arrives over the call itself. */
export type CallEvent =
  /** What the browser needs to connect. */
  | { type: "answer"; answer: string }
  /** Sennie is working something out, or no longer. */
  | { type: "working"; stage: Extract<TurnEvent, { type: "stage" }>["stage"] | null }
  | { type: "help"; danger: Danger; country: string | null }
  | { type: "saved"; turn: Turn }
  /** One request cannot last as long as a call. Ask again with this at once, and the call goes on. */
  | { type: "again"; pass: string; /** Sealed sound not listened to yet. Sent back as it is, and kept nowhere. */ sound?: string }
  /** Why it is over. "quiet": nobody said anything for a while. "stopped": OpenAI ended it because of what was said. */
  | { type: "over"; why: "ended" | "quiet" | "limit" | "busy" | "stopped" | "failed" };

// Measurements ---------------------------------------------------------------

export type Quality = "valid" | "estimated" | "unreliable";

export type Measurement = {
  metric: string;
  label: string;
  value: number;
  unit: string;
  startMs: number | null;
  endMs: number | null;
  method: string;
  quality: Quality;
};

/** Stored as one document per recording in analysis_runs.artifacts. Anything not measured is left out. */
export type Artifacts = {
  peaks?: number[];
  /** Where someone is speaking, in ms: [start, end]. */
  speech?: [number, number][];
  /** One voice's pitch as MIDI note numbers (69 = A4), null where there is none. */
  pitch?: { stepMs: number; midi: (number | null)[] };
  notes?: { startMs: number; endMs: number; midi: number; level: number; /** Sung only: how far from that key, in hundredths of a semitone. */ cents?: number }[];
};

export type RecordingView = {
  turn: Turn;
  /** null when there is nothing to measure, for example an image or with insights off. */
  analysis: "queued" | "running" | "done" | "failed" | null;
  artifacts: Record<string, Artifacts>;
  measurements: { activityId: string; items: Measurement[] }[];
  moments: Moment[];
  /** Other recordings of the same piece, exercise or project, oldest first. */
  comparable: { turnId: string; at: string; title: string }[];
};

export type Moment = { id: string; turnId: string; mediaId: string; startMs: number; endMs: number | null; note: string; createdAt: string };

export type Comparison = {
  basis: string;
  first: { turnId: string; at: string; mediaId: string | null };
  latest: { turnId: string; at: string; mediaId: string | null };
  rows: { metric: string; label: string; unit: string; first: number; latest: number; estimated: boolean }[];
};

// Patterns -------------------------------------------------------------------

/** The last 7 days, the last 30 days, or everything. */
export type Period = "week" | "month" | "all";

/** The page can only draw these. Nothing a model writes can add another. */
export type Widget =
  | { type: "stats"; items: { label: string; value: string; about?: string }[] }
  | { type: "trend"; label: string; about: string; unit: string; basis: string; points: { turnId: string; mediaId: string | null; at: string; value: number; quality: Quality }[] }
  | { type: "compare"; comparison: Comparison }
  | { type: "sessions"; items: { turnId: string; conversationId: string; mediaId: string | null; title: string; at: string; seconds: number; /** Part of a longer recording, so its length is an estimate. */ rough: boolean }[] }
  | { type: "topics"; items: { name: string; count: number }[] }
  | { type: "moments"; items: Moment[] }
  | { type: "sources"; items: Source[] }
  | { type: "projects"; items: { id: string; name: string; sessions: number; seconds: number; turnIds: string[] }[] }
  | { type: "goals"; items: Goal[] };

/** What was counted in some days. Calls and recordings have their own time, and neither is ever part of the other. */
export type Counts = {
  activeDays: number;
  conversations: number;
  calls: number;
  /** How long the calls were connected. */
  liveSeconds: number;
  /** Messages with something written. */
  texts: number;
  audios: number;
  audioSeconds: number;
  videos: number;
  videoSeconds: number;
  photos: number;
  /** Practice in one conversation on one day is one session, however many messages it took. */
  practice: number;
  /** Of that, what was recorded. */
  practiceSeconds: number;
  /** Some of it was part of a longer recording, so it is an estimate. */
  practiceRough: boolean;
  made: number;
};

/** A day, a week or a month, with what was done in it. */
export type Slot = { starts: string; ends: string; counts: Counts; did: { kind: ActivityKind; label: string | null; title: string; sessions: number }[] };

export type MadeItem = { root: string; title: string; kind: string; conversationId: string; status: string; tries: number };
export type MadeSummary = { made: number; used: number; finished: number; items: MadeItem[] };

export type PatternSection = {
  kind: ActivityKind;
  /** Set when something outside the listed kinds has its own section. */
  label: string | null;
  title: string;
  summary: string;
  /** Recorded, not talked live. */
  seconds: number;
  rough: boolean;
  sessions: number;
  latest: string;
  made: MadeItem[];
  widgets: Widget[];
};

export type PatternsView = {
  period: Period;
  starts: string;
  ends: string;
  /** Made up, to show what the page can look like. */
  sample: boolean;
  /** Nothing that counts has ever been shared. */
  empty: boolean;
  counts: Counts;
  chart: { unit: "day" | "week" | "month"; slots: Slot[] };
  /** The days of the last 12 weeks with something in them, once there are enough to look at. */
  calendar: Slot[] | null;
  sections: PatternSection[];
  /** What Sennie made for them and what they did with it. Null when there was none. */
  made: MadeSummary | null;
  /** A few sentences put together from the counts. No AI writes them. */
  lookingBack: string[] | null;
};

// Kept in mind ----------------------------------------------------------------

export type MemoryKind = "person" | "ongoing_activity" | "preference" | "plan" | "fact";
export type Memory = { id: string; kind: MemoryKind; content: string; enabled: boolean; createdAt: string; turnId: string | null };
export type Goal = { id: string; content: string; kind: ActivityKind | null; status: "suggested" | "active" | "done"; createdAt: string };
export type Me = { voice: VoiceId; memoryEnabled: boolean; insightsEnabled: boolean };
