/** What is known about the start of a conversation, oldest first. */
export type Said = { request: string; transcript: string; titles: string[]; /** Something was recorded, photographed or uploaded. */ media: boolean };

const LONG = 60;
/** Sounds and small words people begin with. They say nothing about what it was. */
const OPENERS = /^(?:(?:uh+|um+|hm+|mm+|mm-?hmm|ah+|oh|erm|okay|ok|so|yeah|yes|well|hey|hi|hello|like|you know|all right|alright|and|but|sennie)\b[\s,.!?;:…-]*)+/iu;

/** Cut between words, with a mark that there was more. */
export function shorten(text: string, most = LONG): string {
  const whole = text.replace(/\s+/g, " ").trim();
  if (whole.length <= most) return whole;
  const cut = whole.slice(0, most);
  const space = cut.lastIndexOf(" ");
  return `${(space > most / 2 ? cut.slice(0, space) : cut).replace(/[\s,.;:!?–—-]+$/u, "")}…`;
}

const words = (text: string) => text.match(/[\p{L}\p{N}'’]+/gu)?.length ?? 0;
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** The first sentence that says something, without the sounds and half words before it. */
function sentence(transcript: string): string {
  const clean = transcript.replace(/\[[^\]]*\]?/g, " ").replace(/\s+/g, " ").trim();
  const parts = (clean.match(/[^.!?…]+[.!?…]*/gu) ?? []).map((part) => part.trim().replace(/^[\s.,…-]+/u, "").replace(OPENERS, "").trim());
  return parts.find((part) => words(part) >= 4) ?? parts.find((part) => words(part) === 3) ?? "";
}

/** A name for a conversation from what is already there: what it was about, else what they wrote, else what they said. */
export function titleOf(turns: Said[]): string {
  const about = turns.flatMap((turn) => turn.titles).find((title) => title.trim());
  if (about) return shorten(about);
  const wrote = turns.find((turn) => turn.request.trim());
  if (wrote) return shorten(capital(wrote.request.trim()));
  for (const turn of turns) {
    const said = sentence(turn.transcript);
    if (said) return shorten(capital(said)).replace(/[.,]$/, "");
  }
  if (turns.some((turn) => turn.media)) return "Something you shared";
  return turns.some((turn) => turn.transcript.trim()) ? "Live conversation" : "Conversation";
}
