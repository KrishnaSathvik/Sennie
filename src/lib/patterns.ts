import { addDays, formatDay } from "./dates.ts";
import type { Moment, Patterns, RangePatterns, TopicBar } from "./types.ts";

export type PatternTurn = {
  id: string;
  day: string;
  hour: number;
  seconds: number;
  lightness: number;
  topics: { name: string; effect: "lifts" | "weighs" | "neutral" }[];
  mismatch: { quote: string; note: string; atSeconds: number } | null;
};

/** Below this many talks the page shows the sample instead. */
export const ENOUGH_TALKS = 3;

const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const weekday = (day: string) => formatDay(day, { weekday: "long" });

function partOfDay(hour: number): "morning" | "afternoon" | "night" {
  if (hour >= 5 && hour < 12) return "morning";
  if (hour >= 12 && hour < 18) return "afternoon";
  return "night";
}

/** Average lightness per day, oldest first. */
function byDay(turns: PatternTurn[]): { day: string; lightness: number }[] {
  const days = new Map<string, number[]>();
  for (const turn of turns) days.set(turn.day, [...(days.get(turn.day) ?? []), turn.lightness]);
  return [...days]
    .map(([day, values]) => ({ day, lightness: mean(values) }))
    .sort((a, b) => a.day.localeCompare(b.day));
}

/** The one day that stands out, or null when none does. */
function lightest(days: { day: string; lightness: number }[]): string | null {
  if (days.length < 2) return null;
  const top = Math.max(...days.map((day) => day.lightness));
  const best = days.filter((day) => day.lightness === top);
  return best.length === 1 ? best[0].day : null;
}

function sounded(lightness: number): string {
  if (lightness < 1.25) return "heavy";
  if (lightness < 2) return "a little heavy";
  if (lightness < 2.75) return "steady";
  if (lightness < 3.5) return "light";
  return "bright";
}

function topicBars(turns: PatternTurn[], effect: "lifts" | "weighs"): TopicBar[] {
  const found = new Map<string, PatternTurn[]>();
  for (const turn of turns) {
    for (const topic of turn.topics) {
      if (topic.effect === effect) found.set(topic.name, [...(found.get(topic.name) ?? []), turn]);
    }
  }
  // Twice is the least that can honestly be called a pattern.
  const repeated = [...found].filter(([, seen]) => seen.length >= 2).sort((a, b) => b[1].length - a[1].length);
  const most = repeated[0]?.[1].length ?? 1;
  return repeated.slice(0, 5).map(([name, seen]) => {
    const clearest = [...seen].sort((a, b) =>
      effect === "lifts" ? b.lightness - a.lightness : a.lightness - b.lightness,
    )[0];
    return { name, amount: Math.round((seen.length / most) * 100), turnId: clearest.id, startAt: 0 };
  });
}

function timesOfDay(turns: PatternTurn[]): Pick<RangePatterns, "times" | "timesNote"> {
  const parts = (["morning", "afternoon", "night"] as const).map((part) => ({
    name: `${capital(part)}s`,
    values: turns.filter((turn) => partOfDay(turn.hour) === part).map((turn) => turn.lightness),
  }));
  const known = parts.filter((part) => part.values.length >= 2);
  if (known.length < 2) return { times: [], timesNote: null };
  const ranked = known.map((part) => ({ name: part.name, value: mean(part.values) })).sort((a, b) => b.value - a.value);
  return {
    times: known.map((part) => ({ name: part.name, amount: barHeight(mean(part.values)) })),
    timesNote: ranked[0].value - ranked[1].value >= 0.25 ? `${ranked[0].name}, so far.` : "About the same, so far.",
  };
}

/** Even the heaviest day keeps a visible bar. */
const barHeight = (lightness: number) => Math.round(16 + (lightness / 4) * 80);

function headline(turns: PatternTurn[], range: "week" | "month", lifts: TopicBar[], weighs: TopicBar[]): string {
  const days = byDay(turns);
  if (days.length === 0) return `No talks this ${range} yet.`;
  if (range === "month" && lifts[0] && weighs[0] && lifts[0].name !== weighs[0].name) {
    return `This month you sounded lighter around ${lifts[0].name}, and heavier around ${weighs[0].name}.`;
  }
  if (days.length >= 3) {
    // Where the change was sharpest, if it was sharp enough to say out loud.
    let split = { at: 0, change: 0 };
    for (let at = 1; at < days.length; at++) {
      const change =
        mean(days.slice(at).map((day) => day.lightness)) - mean(days.slice(0, at).map((day) => day.lightness));
      if (Math.abs(change) > Math.abs(split.change)) split = { at, change };
    }
    if (Math.abs(split.change) >= 0.75) {
      const since =
        range === "week" ? weekday(days[split.at].day) : formatDay(days[split.at].day, { month: "long", day: "numeric" });
      return split.change > 0
        ? `You sounded heavier at first, and lighter since ${since}.`
        : `You sounded lighter at first, and heavier since ${since}.`;
    }
  }
  return `You sounded ${sounded(mean(days.map((day) => day.lightness)))} this ${range}.`;
}

function forRange(turns: PatternTurn[], range: "week" | "month"): RangePatterns {
  const lifts = topicBars(turns, "lifts");
  const weighs = topicBars(turns, "weighs");
  const best = lightest(byDay(turns));
  const titled = (bars: TopicBar[]) => bars.map((bar) => ({ ...bar, name: capital(bar.name) }));
  const counts = new Map<string, number>();
  for (const turn of turns) for (const topic of turn.topics) counts.set(topic.name, (counts.get(topic.name) ?? 0) + 1);
  return {
    headline: headline(turns, range, lifts, weighs),
    talks: turns.length,
    seconds: turns.reduce((sum, turn) => sum + turn.seconds, 0),
    lightestDay: best && formatDay(best, range === "week" ? { weekday: "short" } : { month: "short", day: "numeric" }),
    lifts: titled(lifts),
    weighs: titled(weighs),
    ...timesOfDay(turns),
    returning: [...counts]
      .filter(([, count]) => count >= 2)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([name, count]) => ({ name: capital(name), count })),
    mismatches: turns
      .filter((turn) => turn.mismatch !== null)
      .sort((a, b) => b.day.localeCompare(a.day) || b.hour - a.hour)
      .slice(0, 5)
      .map((turn) => {
        const { quote, note, atSeconds } = turn.mismatch!;
        const moment: Moment = { turnId: turn.id, startAt: Math.max(0, Math.min(atSeconds, turn.seconds) - 1) };
        return { ...moment, quote, note, when: `${weekday(turn.day)} ${partOfDay(turn.hour)}` };
      }),
  };
}

export function monthGrid(today: string, levels: Map<string, number>): Patterns["month"] {
  const first = `${today.slice(0, 8)}01`;
  const days: Patterns["month"]["days"] = [];
  for (let day = first; day.slice(0, 7) === first.slice(0, 7); day = addDays(day, 1)) {
    days.push({ date: day, number: days.length + 1, level: levels.get(day) ?? null });
  }
  return {
    name: formatDay(first, { month: "long" }),
    lead: (new Date(`${first}T00:00:00Z`).getUTCDay() + 6) % 7,
    days,
  };
}

export function buildPatterns(turns: PatternTurn[], today: string): Patterns {
  const weekStart = addDays(today, -6);
  const week = turns.filter((turn) => turn.day >= weekStart && turn.day <= today);
  const month = turns.filter((turn) => turn.day.slice(0, 7) === today.slice(0, 7));
  const weekDays = new Map(byDay(week).map((day) => [day.day, day.lightness]));
  const best = lightest(byDay(week));
  return {
    sample: false,
    days: Array.from({ length: 7 }, (_, index) => {
      const date = addDays(weekStart, index);
      const lightness = weekDays.get(date);
      return {
        date,
        label: formatDay(date, { weekday: "narrow" }),
        name: weekday(date),
        height: lightness === undefined ? null : barHeight(lightness),
        best: date === best,
      };
    }),
    bestDay: best && weekday(best),
    // The calendar runs the other way: 0 is lightest.
    month: monthGrid(today, new Map(byDay(month).map((day) => [day.day, 4 - Math.round(day.lightness)]))),
    ranges: { week: forRange(week, "week"), month: forRange(month, "month") },
  };
}
