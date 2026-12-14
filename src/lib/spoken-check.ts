// The voice is a model that talks, so it could say something else than it was given. It also tells what it said.
// Only a piece said exactly as written is played. Spelling may differ: "96" and "ninety-six" are the same thing said.

const UNITS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
// Written as a sign before the number and said as a word after it, so their place says nothing.
const SIGNS = new Set(["$", "%", "dollar", "dollars", "percent"]);

/** The words, and every digit of every number in order. */
function read(text: string): { words: string; digits: string } {
  const tokens = text.normalize("NFKC").toLowerCase().replace(/['’]/g, "").replace(/(\d),(?=\d{3})/g, "$1").replace(/&/g, " and ").match(/\d+|[$%]|[\p{L}\p{M}]+/gu) ?? [];
  let words = "";
  let digits = "";
  for (let at = 0; at < tokens.length; at++) {
    if (SIGNS.has(tokens[at])) continue;
    if (/^\d/.test(tokens[at])) {
      digits += tokens[at];
      continue;
    }
    const found = numberAt(tokens, at);
    if (!found) words += tokens[at];
    else {
      digits += found.value;
      at += found.length - 1;
      if (tokens[at + 1] === "point" && (/^\d/.test(tokens[at + 2] ?? "") || numberAt(tokens, at + 2))) at++;
    }
  }
  return { words, digits };
}

/** A number in English words that starts here. "Nineteen ninety" is two, which gives the same digits. */
function numberAt(tokens: string[], start: number): { value: number; length: number } | null {
  let whole = 0;
  let part: number | null = null;
  let last = Infinity; // What came before allows only something smaller after it.
  let at = start;
  for (; at < tokens.length; at++) {
    const token = tokens[at];
    const unit = UNITS.indexOf(token);
    const ten = TENS.indexOf(token) * 10;
    if (unit >= 0) {
      if (last <= 19 || (last < 100 && (unit === 0 || unit > 9))) break;
      [part, last] = [(part ?? 0) + unit, unit > 0 ? unit : 1];
    } else if (token && ten > 0) {
      if (last < 100) break;
      [part, last] = [(part ?? 0) + ten, ten];
    } else if (token === "hundred" && part !== null) [part, last] = [part * 100, 100];
    else if (token === "thousand" && part !== null) [whole, part, last] = [whole + part * 1000, 0, 1000];
    else if (token === "and" && (last === 100 || last === 1000) && at > start && [...UNITS, ...TENS.slice(2)].includes(tokens[at + 1])) continue;
    else break;
  }
  return part === null ? null : { value: whole + part, length: at - start };
}

export function saidAs(text: string, said: string): boolean {
  const [given, heard] = [read(text), read(said)];
  return given.words === heard.words && given.digits === heard.digits;
}
