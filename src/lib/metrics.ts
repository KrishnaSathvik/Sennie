import type { ActivityKind } from "./activities.ts";

export type MetricDefinition = {
  id: string;
  label: string;
  unit: "s" | "wpm" | "count" | "note" | "cents" | "Hz" | "dB" | "BPM" | "%" | "ms";
  /** Which activities it is measured for. */
  kinds: readonly ActivityKind[];
  /** How it is measured, in plain words. */
  method: string;
  /**
   * How values from several recordings become one. "ratio" is a mean weighted by time:
   * speaking_pace by the measurement's endMs - startMs, articulation_rate by speech_seconds.
   */
  aggregate: "sum" | "mean" | "median" | "ratio";
  /** Recordings needed before a trend means anything. */
  minimumSamples: number;
  /** Only recordings of the same piece may be compared. */
  needsTarget: boolean;
  /** Only measured against a recording the person chose as the version to match. */
  needsReference: boolean;
};

const ANY: readonly ActivityKind[] = [
  "personal_conversation", "speaking_practice", "interview_practice", "language_learning", "singing", "instrument_practice",
  "music_creation", "creative_project", "physical_activity", "cooking", "learning", "sound_identification", "other",
];
const SPOKEN: readonly ActivityKind[] = ["personal_conversation", "speaking_practice", "interview_practice", "language_learning"];
const SUNG: readonly ActivityKind[] = ["singing"];
const PLAYED: readonly ActivityKind[] = ["instrument_practice", "music_creation"];
const MUSIC: readonly ActivityKind[] = [...SUNG, ...PLAYED];
const REHEARSED: readonly ActivityKind[] = ["singing", "instrument_practice"];

type Rest = Pick<MetricDefinition, "aggregate" | "minimumSamples"> & Partial<Pick<MetricDefinition, "needsTarget" | "needsReference">>;
const define = (id: string, label: string, unit: MetricDefinition["unit"], kinds: readonly ActivityKind[], method: string, rest: Rest): MetricDefinition =>
  ({ id, label, unit, kinds, method, needsTarget: false, needsReference: false, ...rest });

const sum = { aggregate: "sum", minimumSamples: 5 } as const;
const ratio = { aggregate: "ratio", minimumSamples: 5 } as const;
const median = { aggregate: "median", minimumSamples: 5 } as const;
const piece = { aggregate: "median", minimumSamples: 5, needsTarget: true } as const;
const matched = { aggregate: "mean", minimumSamples: 5, needsTarget: true, needsReference: true } as const;

/** Nothing here says whether more or less is better, because we never claim that. */
export const METRICS: Record<string, MetricDefinition> = Object.fromEntries([
  define("activity_seconds", "Time spent", "s", ANY, "Length of this part of the recording", sum),
  define("speech_seconds", "Time speaking", "s", SPOKEN, "Added-up time where a voice detector heard speech", sum),
  define("speaking_pace", "Speaking pace", "wpm", SPOKEN, "Words divided by the time from first to last speech, pauses included", ratio),
  define("articulation_rate", "Pace without pauses", "wpm", SPOKEN, "Words divided by time actually speaking", ratio),
  define("filler_words", "Filler words", "count", SPOKEN, "Counted in the transcript: um, uh, erm and the like. A transcript can leave some out", sum),
  define("pause_count", "Pauses", "count", SPOKEN, "Gaps of half a second or more between stretches of speech", sum),
  define("median_pause", "Typical pause", "s", SPOKEN, "Middle length of the gaps between stretches of speech", median),
  define("longest_pause", "Longest pause", "s", SPOKEN, "Longest gap between two stretches of speech", median),
  define("lowest_note", "Lowest note", "note", MUSIC, "Lowest note held long enough to be sure of", piece),
  define("highest_note", "Highest note", "note", MUSIC, "Highest note held long enough to be sure of", piece),
  define("pitch_steadiness", "Pitch variation in held notes", "cents", SUNG, "How far pitch drifts around the middle of each held note, vibrato set aside. 100 cents is one semitone", piece),
  define("longest_note", "Longest held note", "s", SUNG, "Longest stretch on one note", piece),
  define("vibrato_rate", "Vibrato speed", "Hz", SUNG, "Pitch waves per second in held notes", piece),
  define("dynamics", "Loud to quiet range", "dB", MUSIC, "Difference between loud and quiet parts of this recording, not true loudness", piece),
  define("note_count", "Notes", "count", MUSIC, "Notes picked out of the sound", piece),
  define("tempo", "Tempo", "BPM", PLAYED, "Estimated from when notes start. It can come out at half or double", piece),
  define("timing_evenness", "Variation in note gaps", "%", PLAYED, "How much the gaps between notes vary from even ones", piece),
  define("note_accuracy", "Notes matching your reference", "%", REHEARSED, "Notes that line up with the recording chosen as the version to match", matched),
  define("timing_deviation", "Timing difference from your reference", "ms", REHEARSED, "Typical distance between matching notes, after allowing for overall speed", matched),
].map((metric) => [metric.id, metric]));

export const eligible = (kind: ActivityKind): MetricDefinition[] => Object.values(METRICS).filter((metric) => metric.kinds.includes(kind));

const NOTES = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"];

/** A value as people read it: "C4", "4.2 s", "128 words a minute". Takes the metric's id. */
export function formatMetric(metric: string, value: number): string {
  const unit = METRICS[metric]?.unit;
  const whole = Math.round(value);
  switch (unit) {
    case "note": return `${NOTES[((whole % 12) + 12) % 12]}${Math.floor(whole / 12) - 1}`;
    case "s": {
      if (value < 59.95) return `${value.toFixed(1)} s`;
      return whole % 60 ? `${Math.floor(whole / 60)} min ${whole % 60} s` : `${whole / 60} min`;
    }
    case "wpm": return `${whole} words a minute`;
    case "cents": return `${whole} cents`;
    case "Hz": return `${value.toFixed(1)} a second`;
    case "dB": return `${whole} dB`;
    case "BPM": return `${whole} BPM`;
    case "%": return `${whole}%`;
    case "ms": return `${whole} ms`;
    default: return String(whole);
  }
}
