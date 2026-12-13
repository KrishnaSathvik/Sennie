import { addDays, formatDay } from "./dates.ts";
import { monthGrid } from "./patterns.ts";
import type { Patterns, RangePatterns } from "./types.ts";

// Shown, clearly marked, until someone has talked enough for their own patterns to be true.
// 0 is lightest, 4 is heaviest. A missing day had no talk.
const levels: Record<number, number> = {
  2: 1, 4: 3, 5: 2, 6: 1, 8: 0, 9: 2, 10: 3, 11: 0, 12: 1, 15: 4, 16: 3, 17: 2, 18: 1, 20: 2, 21: 0, 24: 1, 27: 3, 28: 2,
};
const weekHeights = [34, 40, 36, 52, 46, 96, 70];

const shared: Pick<RangePatterns, "lifts" | "weighs" | "times" | "timesNote" | "returning" | "mismatches"> = {
  lifts: [
    { name: "Your sister", amount: 92, turnId: null, startAt: 0 },
    { name: "The Colorado trip", amount: 74, turnId: null, startAt: 0 },
    { name: "Cooking on Sundays", amount: 61, turnId: null, startAt: 0 },
  ],
  weighs: [
    { name: "Work deadlines", amount: 84, turnId: null, startAt: 0 },
    { name: "The move", amount: 58, turnId: null, startAt: 0 },
    { name: "Sunday nights", amount: 36, turnId: null, startAt: 0 },
  ],
  times: [
    { name: "Mornings", amount: 86 },
    { name: "Afternoons", amount: 48 },
    { name: "Nights", amount: 34 },
  ],
  timesNote: "Mornings, so far.",
  returning: [
    { name: "The job decision", count: 6 },
    { name: "The move", count: 4 },
    { name: "Your sister", count: 3 },
    { name: "Sleep", count: 2 },
  ],
  mismatches: [
    { turnId: null, startAt: 0, quote: "It's fine, I'm over it.", when: "Tuesday night", note: "Your voice dropped and slowed." },
    { turnId: null, startAt: 0, quote: "Work's good, honestly.", when: "Thursday afternoon", note: "You paused a lot and spoke quietly." },
  ],
};

export function samplePatterns(today: string): Patterns {
  const days = weekHeights.map((height, index) => {
    const date = addDays(today, index - 6);
    return { date, label: formatDay(date, { weekday: "narrow" }), name: formatDay(date, { weekday: "long" }), height, best: index === 5 };
  });
  const month = monthGrid(
    today,
    new Map(Object.entries(levels).map(([day, level]) => [`${today.slice(0, 8)}${day.padStart(2, "0")}`, level])),
  );
  return {
    sample: true,
    days,
    bestDay: days[5].name,
    month,
    ranges: {
      week: {
        ...shared,
        headline: `You sounded heavier at first, and lighter since ${days[3].name}.`,
        talks: 6,
        seconds: 31 * 60,
        lightestDay: formatDay(days[5].date, { weekday: "short" }),
      },
      month: {
        ...shared,
        headline: "This month you sounded lighter around the Colorado trip, and heavier around work deadlines.",
        talks: 18,
        seconds: 134 * 60,
        lightestDay: formatDay(`${today.slice(0, 8)}11`, { month: "short", day: "numeric" }),
      },
    },
  };
}
