import type { BlockType, Creation } from "./blocks.ts";
import type { MadeSummary } from "./types.ts";

/** One thing Sennie made, with the days it matters on in the person's own time zone. */
export type MadeRecord = Pick<Creation, "root" | "version" | "block" | "state" | "used" | "finished"> & {
  turnId: string;
  conversationId: string;
  day: string;
  usedDay: string | null;
  finishedDay: string | null;
  tries: { day: string; at: string }[];
};

const KINDS: Record<BlockType, string> = {
  music: "Music", tone: "Tuner", frets: "Chord shapes", graph: "Graph", quiz: "Quiz", flashcards: "Cards", checklist: "Checklist", recipe: "Recipe",
  table: "Table", chart: "Chart", timeline: "Timeline", diagram: "Diagram", marks: "Marked photo", picture: "Picture", custom: "Interactive", file: "File",
};
/** For "3 quizzes" in a sentence. */
export const MANY: Record<string, string> = {
  Music: "pieces of music", Tuner: "tuners", "Chord shapes": "sets of chord shapes", Graph: "graphs", Quiz: "quizzes", Cards: "sets of cards", Checklist: "checklists", Recipe: "recipes",
  Table: "tables", Chart: "charts", Timeline: "timelines", Diagram: "diagrams", "Marked photo": "marked photos", Picture: "pictures", Interactive: "interactive things", File: "files",
};
/** Things you only look at are never "finished", so nothing is said about it. */
const DOABLE: BlockType[] = ["music", "tone", "quiz", "flashcards", "checklist", "recipe", "custom"];
const MOST = 8;

/** How many new things there are. A changed version or a second try is the same thing. */
export const madeIn = (records: MadeRecord[], starts: string, ends: string): number =>
  [...Map.groupBy(records, (item) => item.root).values()].filter((versions) => {
    const first = versions.map((item) => item.day).sort()[0];
    return first >= starts && first <= ends;
  }).length;

/** Making, opening, trying and finishing are different things, and are never added together. */
export function practiceIn(records: MadeRecord[], starts: string, ends: string, measured: boolean): MadeSummary | null {
  const inside = (day: string | null) => day !== null && day >= starts && day <= ends;
  const groups = [...Map.groupBy(records, (item) => item.root).values()].flatMap((versions) => {
    versions.sort((a, b) => a.version - b.version || a.day.localeCompare(b.day));
    const latest = versions[versions.length - 1];
    const made = inside(versions[0].day); // A new version of it is not another thing.
    const used = versions.some((item) => inside(item.usedDay));
    const finished = versions.some((item) => inside(item.finishedDay));
    const tries = measured ? versions.flatMap((item) => item.tries).filter((item) => inside(item.day)).sort((a, b) => a.at.localeCompare(b.at)) : [];
    if (!versions.some((item) => inside(item.day)) && !used && !finished && tries.length === 0) return [];
    const last = [latest.day, ...versions.flatMap((item) => [item.usedDay ?? "", item.finishedDay ?? ""]), ...tries.map((item) => item.day)].sort().at(-1)!;
    return [{ latest, made, used: used || tries.length > 0, finished, tries, last }];
  });
  if (groups.length === 0) return null;
  groups.sort((a, b) => b.last.localeCompare(a.last));
  return {
    made: groups.filter((item) => item.made).length,
    used: groups.filter((item) => item.used).length,
    finished: groups.filter((item) => item.finished).length,
    items: groups.slice(0, MOST).map(({ latest, used, finished, tries }) => ({
      root: latest.root,
      title: latest.block.title,
      kind: KINDS[latest.block.type],
      conversationId: latest.conversationId,
      status: statusOf(latest, used, finished),
      tries: tries.length,
    })),
  };
}

function statusOf({ block, state }: MadeRecord, used: boolean, finished: boolean): string {
  if (block.type === "quiz") {
    const answered = block.questions.filter((_, index) => state.answers?.[index] != null).length;
    const right = block.questions.filter((item, index) => state.answers?.[index] === item.answer).length;
    if (answered > 0) return answered === block.questions.length ? `${right} of ${answered} right` : `${answered} of ${block.questions.length} answered`;
  }
  if (block.type === "flashcards" && state.known?.length) return `${state.known.length} of ${block.cards.length} known`;
  if (finished) return block.type === "music" ? "Played to the end" : "Finished";
  if (used) return DOABLE.includes(block.type) ? "Started" : "Used";
  return DOABLE.includes(block.type) ? "Not opened yet" : "";
}
