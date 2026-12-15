/** Reads one string field out of JSON that is still arriving. */
export function readStringField(json: string, key: string): { value: string; done: boolean } | null {
  const start = new RegExp(`"${key}"\\s*:\\s*"`).exec(json);
  if (!start) return null;
  const from = start.index + start[0].length;
  let end = from;
  while (end < json.length && json[end] !== '"') {
    const width = json[end] === "\\" ? (json[end + 1] === "u" ? 6 : 2) : 1;
    if (end + width > json.length) break;
    end += width;
  }
  return { value: JSON.parse(`"${json.slice(from, end)}"`), done: json[end] === '"' };
}

/** The first whole sentence, once the text after it proves it ended. */
export function firstSentence(text: string): string | null {
  const match = /^.{8,}?[.!?]["'”’)]*(?=\s)/su.exec(text);
  return match ? match[0] : null;
}

/** Words a voice can say: no addresses, emoji or marks that only mean something on a screen. */
export function speakable(text: string): string {
  return text
    .replace(/\[([^\]]+)\]\(https?:[^)\s]*\)/g, "$1")
    .replace(/\(?\bhttps?:\/\/[^\s)]+\)?/g, "")
    .replace(/^\s*(?:#{1,6}|[-*•]|\d{1,2}[.)])\s+/gm, "")
    .replace(/\*\*|__|`|(?<![\w*])\*(?=\S)|(?<=\S)\*(?![\w*])/g, "")
    .replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}]/gu, "")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/ +([.,!?;:]|$)/gm, "$1")
    .trim();
}

/** A reply as they heard it, when they cut in after some of its words. */
export function heardPart(reply: string, words: number | null): string {
  const all = reply.split(/\s+/).filter(Boolean);
  if (words === null || words >= all.length) return reply;
  return words === 0 ? "(they cut in before you said anything)" : `${all.slice(0, words).join(" ")}… (they stopped you here and did not hear the rest)`;
}

/** Whole sentences, up to `most` characters at a time. Given about 200 at once, the voice sometimes leaves out the last sentence. */
export function passages(text: string, most: number): string[] {
  const found: string[] = [];
  for (const sentence of text.split(/(?<=[.!?…]["'”’)]*\s+)(?=\S)/)) {
    const last = found.at(-1);
    if (last !== undefined && last.length + sentence.length <= most) found[found.length - 1] = last + sentence;
    else found.push(sentence);
  }
  return found;
}

/** Added to what Sennie said when nothing is there yet, so it never talks as if it were. */
export const notThere = (state: "working" | "missing") =>
  state === "working" ? " (what you said you would put on their screen is still being made)" : " (what you said you would put on their screen was NOT made, so they do not have it. Be plain about that if it comes up)";

/** The web address someone typed, or null. Only ever one they gave us, never one a model wrote. */
export function addressIn(typed: string): string | null {
  const found = /\bhttps?:\/\/[^\s<>"]+/i.exec(typed)?.[0].replace(/[.,;:!?)\]}'’”]+$/, "");
  if (!found || !URL.canParse(found)) return null;
  const { hostname, username } = new URL(found);
  const open = hostname.includes(".") && !/^[\d.]+$|\.(local|internal|localhost)$/i.test(hostname) && !hostname.startsWith("[") && !username;
  return open ? found : null;
}
