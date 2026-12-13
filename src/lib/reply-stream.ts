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
