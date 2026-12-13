export type VoiceId = "calm" | "playful" | "neutral";

export type Turn = {
  id: string;
  conversationId: string;
  createdAt: string;
  transcript: string;
  reply: string;
  crisis: boolean;
};

export type ConversationSummary = { id: string; title: string; createdAt: string };

/** One line of the /api/turn response body. */
export type TurnEvent =
  | { type: "heard" }
  | { type: "voice"; audio: string }
  | { type: "voice-end" }
  | { type: "saved"; turn: Turn }
  | { type: "error"; code: "failed" };

/** Something that can be tapped to hear the real clip. turnId is null in the sample. */
export type Moment = { turnId: string | null; startAt: number };

export type TopicBar = Moment & { name: string; amount: number };

export type RangePatterns = {
  headline: string;
  talks: number;
  seconds: number;
  lightestDay: string | null;
  lifts: TopicBar[];
  weighs: TopicBar[];
  times: { name: string; amount: number }[];
  timesNote: string | null;
  returning: { name: string; count: number }[];
  mismatches: (Moment & { quote: string; when: string; note: string })[];
};

export type Patterns = {
  sample: boolean;
  days: { date: string; label: string; name: string; height: number | null; best: boolean }[];
  bestDay: string | null;
  month: { name: string; lead: number; days: { date: string; number: number; level: number | null }[] };
  ranges: { week: RangePatterns; month: RangePatterns };
};
