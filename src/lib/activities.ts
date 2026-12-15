/**
 * These decide what can be measured and how it is counted, not what Sennie understands. What someone did can be anything:
 * its own name goes in an activity's label. Sennie works both out. Nobody picks a mode, but anyone can correct it.
 */
export const ACTIVITY_KINDS = [
  "personal_conversation",
  "speaking_practice",
  "interview_practice",
  "language_learning",
  "singing",
  "instrument_practice",
  "music_creation",
  "creative_project",
  "physical_activity",
  "cooking",
  "learning",
  "sound_identification",
  "visual_exploration",
  "general_question",
  "other",
] as const;

export type ActivityKind = (typeof ACTIVITY_KINDS)[number];

export const ACTIVITY_LABELS: Record<ActivityKind, string> = {
  personal_conversation: "Conversations",
  speaking_practice: "Speaking practice",
  interview_practice: "Interview practice",
  language_learning: "Language practice",
  singing: "Singing",
  instrument_practice: "Music practice",
  music_creation: "Making music",
  creative_project: "Projects",
  physical_activity: "Movement",
  cooking: "Cooking",
  learning: "Learning",
  sound_identification: "Sounds",
  visual_exploration: "Things you showed",
  general_question: "Questions",
  other: "Everything else",
};

/** Fifteen kinds are too many colors to tell apart, so charts color these five groups. A group always keeps its color. */
export const FAMILIES = {
  music: "Music",
  speaking: "Speaking",
  talks: "Conversations",
  making: "Making",
  asking: "Questions and more",
} as const;
export type Family = keyof typeof FAMILIES;
export const FAMILY_OF: Record<ActivityKind, Family> = {
  singing: "music",
  instrument_practice: "music",
  music_creation: "music",
  speaking_practice: "speaking",
  interview_practice: "speaking",
  language_learning: "speaking",
  personal_conversation: "talks",
  creative_project: "making",
  physical_activity: "making",
  cooking: "making",
  visual_exploration: "making",
  learning: "asking",
  sound_identification: "asking",
  general_question: "asking",
  other: "asking",
};

/** What to call one activity. */
export const nameOf = ({ kind, label }: { kind: ActivityKind; label: string | null }): string => label ?? ACTIVITY_LABELS[kind];

export const isActivityKind = (value: unknown): value is ActivityKind => ACTIVITY_KINDS.includes(value as ActivityKind);

/** Kinds that count as practice, so days and progress mean something. */
export const PRACTICE_KINDS: readonly ActivityKind[] = [
  "speaking_practice",
  "interview_practice",
  "language_learning",
  "singing",
  "instrument_practice",
  "physical_activity",
];
