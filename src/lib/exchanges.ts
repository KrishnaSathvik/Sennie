/**
 * Makes messages out of a live call. Both can talk at the same time, and the words come in pieces with the time they were
 * said, so nobody says where a message ends. Here one is what they said and what Sennie said to it, until they speak again.
 */

export type Piece = { who: "you" | "lilt"; text: string; start: number; end: number };
export type Exchange = { you: string; lilt: string };

/** "Mm-hm" while the other one talks is listening, not an answer. */
const LISTENING_WORDS = 3;
const LISTENING_GAP = 1500;
/** Going on sooner than this, it was the beginning of the answer after all. */
const SAME_BREATH = 700;

const count = (text: string) => text.split(/\s+/).filter(Boolean).length;

export class Exchanges {
  now: Exchange = { you: "", lilt: "" };
  /** When Sennie began to answer what is being said now. */
  private answered = 0;
  /** A word or two of Sennie's between theirs. */
  private aside: { text: string; start: number; end: number } | null = null;
  /** When each was heard last, in milliseconds of the call. */
  readonly last = { you: 0, lilt: 0 };
  private readonly onDone: (done: Exchange) => void;

  /** `from`: pieces from before this were counted already. After a new connection the last few seconds come again. */
  constructor(onDone: (done: Exchange) => void, from: { you: number; lilt: number } = { you: 0, lilt: 0 }) {
    this.onDone = onDone;
    this.last = { ...from };
  }

  add({ who, text, start, end }: Piece): void {
    if (end <= this.last[who]) return;
    // The end of what they said, written down only after the answer began.
    const late = who === "you" && this.now.you !== "" && (start < this.answered || !/[\p{L}\p{N}]/u.test(text));
    if (who === "you" && this.now.lilt.trim() && !late) {
      const onlyListening = this.now.you && count(this.now.lilt) <= LISTENING_WORDS && start - this.last.you < LISTENING_GAP;
      if (onlyListening) {
        this.aside = { text: this.now.lilt, start: this.answered, end: this.last.lilt };
        this.now.lilt = "";
      } else this.finish();
    }
    if (who === "lilt" && !this.now.lilt.trim()) {
      const same = this.aside && start - this.aside.end < SAME_BREATH ? this.aside : null;
      this.answered = same?.start ?? start;
      this.now.lilt = same?.text ?? "";
      this.aside = null;
    }
    this.now[who] += text;
    this.last[who] = end;
  }

  /** Whatever there is becomes a message, such as when the call ends. */
  finish(): void {
    const done = { you: tidy(this.now.you).replace(/ ([.,!?])(?!\d) ?/g, "$1 ").trim(), lilt: tidy(voiced(this.now.lilt)) };
    this.now = { you: "", lilt: "" };
    this.aside = null;
    if (done.you || done.lilt) this.onDone(done);
  }
}

/**
 * The voice's words without the sounds it writes down in between, such as "[laughs]", also while one is still being written,
 * and without the full stop that is left of an "Mm-hm" before them.
 */
export const voiced = (text: string) => text.replace(/\[[^[\]]{0,40}(?:\]|$)/g, "").replace(/^[\s.,!?;:…]+/, "");
export const tidy = (text: string) => text.replace(/\s+/g, " ").trim();
