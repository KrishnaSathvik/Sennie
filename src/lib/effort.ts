export type Effort = "low" | "medium" | "high";

const HARD = /\b(step by step|in detail|detailed|in depth|explain (how|why)|walk me through|compare|pros and cons|trade-?offs?|analy[sz]e|thorough(ly)?|debug|troubleshoot)\b/i;
const STUCK = /\b(still (not|isn't|doesn't|won't)|tried everything|keeps? (failing|breaking|crashing)|root cause)\b/i;

/**
 * How hard Astra should think, chosen before it starts and without paying for another call.
 * Only typed words can be judged in advance, so a spoken message starts low and stays quick.
 */
export function effortFor(typed: string, results = 0): Effort {
  if (HARD.test(typed) && STUCK.test(typed)) return "high";
  return HARD.test(typed) || STUCK.test(typed) || typed.length > 900 || results > 1 ? "medium" : "low";
}
