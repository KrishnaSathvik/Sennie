// Whether two notes say the same thing, by the words that carry it. Rough on purpose: it only decides that something a
// person deleted or switched off is not learned again by itself. Asked for by name, it always is.

const SMALL = new Set("the and for are was were has have had with from that this they them their you your youre youve she her his him its who which into about not called".split(" "));

/** Scripts written without spaces are cut into pairs of letters. */
export function noteWords(text: string): string[] {
  const found = text.normalize("NFKC").toLowerCase().replace(/['’]/g, "").match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
  const words = found.flatMap((word) =>
    /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u.test(word) && word.length > 2 ? Array.from({ length: word.length - 1 }, (_, at) => word.slice(at, at + 2)) : [word],
  );
  return [...new Set(words.filter((word) => !SMALL.has(word) && (word.length >= 3 || /[^\p{Script=Latin}\d]/u.test(word))))];
}

/** "Run 5 km" and "Run 10 km" are two goals, though only the number differs. */
export const goalNumbers = (text: string) => (text.normalize("NFKC").match(/\p{N}+/gu) ?? []).sort().join(" ");

/** Stricter than for a note: "Learn songs in French" is not "Learn songs in Spanish". Works on hashed words too. */
export function sameGoal(a: string[], b: string[]): boolean {
  const most = Math.max(a.length, b.length);
  return most > 0 && a.filter((word) => b.includes(word)).length / most >= 0.75;
}

/** Works on hashed words just as well. */
export function sameNote(a: string[], b: string[]): boolean {
  const shared = a.filter((word) => b.includes(word)).length;
  const [less, more] = [Math.min(a.length, b.length), Math.max(a.length, b.length)];
  return less === 1 ? shared === 1 && more === 1 : shared >= 2 && shared / less >= 0.6;
}
