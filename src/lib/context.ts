/**
 * What older part of a long talk goes along with a new message. The last few messages always go; of the ones before them,
 * only a handful: how the talk began, what they asked Sennie to do or not do, and what shares the most words with now.
 * The same rules for a saved talk on the server and for a private one that lives only on the screen.
 */

export type Said = { you: string; lilt: string };
/** One older message, oldest first. */
export type Older = Said & { id: string };

/** Messages that always go, whole. */
export const RECENT = 6;
/** At most this many older ones besides. */
const MOST = 6;
/** And at most this much text for them all, so a long talk costs about the same as a short one. */
const MOST_CHARACTERS = 3200;
const THEIRS = 320;
const LILTS = 240;

/** What they tell Sennie about how to go on: a wish, a rule, a correction. Kept, however long ago it was said. */
const ASKED =
  /\b(always|never|don'?t|do not|stop|please|remember|from now on|instead|rather|prefer|i'?d like|i want you|call me|my name is|actually|i meant|not what i|that'?s wrong|correction|keep it|use (the|my)|only)\b|^\s*no\b/i;

const COMMON = new Set(
  "about after again also been before being both could does doing done each even every from have here into just know like little make many more most much must need only other over really said same should some still such sure take than that their them then there these they thing think this those through very want well were what when where which while will with would your yours you're that's it's i'm i've don't can't".split(" "),
);

/** The words that say what something is about. */
export function wordsOf(text: string): Set<string> {
  return new Set((text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((word) => (word.length >= 4 || /\p{N}/u.test(word)) && !COMMON.has(word)));
}

const cut = (text: string, most: number) => (text.length > most ? `${text.slice(0, most - 1).trimEnd()}…` : text);

/**
 * Picks from `older` what still matters for `now`: the words of the new message and of the last ones.
 * Returned oldest first, each shortened, the whole bounded.
 */
export function pickOlder(older: Older[], now: string): Older[] {
  if (older.length === 0) return [];
  const asked = wordsOf(now);
  const chosen = new Map<string, Older>();
  const take = (item: Older) => chosen.size < MOST && !chosen.has(item.id) && chosen.set(item.id, item);

  // How it began: often what the whole talk is for.
  take(older[0]);
  // What they asked of Sennie, newest first.
  for (const item of [...older].reverse().filter((item) => ASKED.test(item.you)).slice(0, 2)) take(item);
  // The rest by how much they share with now. A rarer word counts for more; on a tie, the newer one.
  const seen = new Map<string, number>();
  const words = older.map((item) => wordsOf(`${item.you} ${item.lilt}`));
  for (const set of words) for (const word of set) seen.set(word, (seen.get(word) ?? 0) + 1);
  const scored = older
    .map((item, index) => ({ item, index, score: [...words[index]].filter((word) => asked.has(word)).reduce((sum, word) => sum + 1 / (seen.get(word) ?? 1), 0) }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || b.index - a.index);
  for (const { item } of scored) take(item);

  let room = MOST_CHARACTERS;
  return older
    .filter((item) => chosen.has(item.id))
    .map((item) => ({ id: item.id, you: cut(item.you, THEIRS), lilt: cut(item.lilt, LILTS) }))
    .filter((item) => (room -= item.you.length + item.lilt.length) >= 0);
}
