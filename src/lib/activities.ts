/** What a recording is about. Lilt works this out. Nobody picks a mode, but anyone can correct it. */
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
