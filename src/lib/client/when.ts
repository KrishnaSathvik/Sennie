export function dayLabel(iso: string): string {
  const date = new Date(iso);
  const midnight = (value: Date) => new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime();
  const ago = Math.round((midnight(new Date()) - midnight(date)) / 86_400_000);
  if (ago === 0) return "Today";
  if (ago === 1) return "Yesterday";
  return date.toLocaleDateString("en-US", ago < 7 ? { weekday: "long" } : { month: "long", day: "numeric" });
}

export const timeLabel = (iso: string) =>
  new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });

/** 0:07, 12:40 */
export const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;

/** "40 seconds", "8 minutes", "2 hours 5 minutes" */
export function howLong(seconds: number): string {
  const count = (value: number, word: string) => `${value} ${word}${value === 1 ? "" : "s"}`;
  if (seconds < 60) return count(Math.round(seconds), "second");
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return count(minutes, "minute");
  return `${count(Math.floor(minutes / 60), "hour")}${minutes % 60 ? ` ${count(minutes % 60, "minute")}` : ""}`;
}

export const dateLabel = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });

/** The day inside a sentence: "today", "on Tuesday", "on March 3" */
export function sentenceDay(iso: string): string {
  const day = dayLabel(iso);
  return day === "Today" || day === "Yesterday" ? day.toLowerCase() : `on ${day}`;
}
