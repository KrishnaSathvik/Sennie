import type { Written } from "./types.ts";

/** A list meant for choosing what to do next, going by what Sennie called it. Steps, ingredients and words to learn are not. */
const CHOICES = /\b(try|ask|ideas?|start|begin|explore|we (can|could) do|what next)\b/i;
/** Said by them to Sennie: "Teach me something", "Let's talk", "Draw my house". */
const TO_SENNIE = /\b(me|my|us|our)\b|\blet['’]s\b|^(can|could|would|will) you\b/i;
/** Said to them, or a line of their own for someone else. */
const NOT_TO_SENNIE = /^(i|i['’]\w+|my|we|hi|hello|dear)\b|\byour(self)?\b/i;

/** Whether each line can be sent as it stands. When in doubt it stays a list, because a wrong button sends something nobody meant to say. */
export function canBeAsked({ title, items }: Pick<Written, "title" | "items">): boolean {
  if (items.length < 2 || !title || !CHOICES.test(title) || items.some((item) => NOT_TO_SENNIE.test(item) || item.length > 120)) return false;
  return items.filter((item) => TO_SENNIE.test(item)).length * 3 >= items.length * 2;
}
