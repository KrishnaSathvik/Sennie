const APART = 32; // Between two words, when nothing hurries them.
const AT_MOST = 400; // No word waits longer than this after it arrived.
const REST = 150; // What is still to come once the whole reply is there.

/** When each word of one reply starts to show, in milliseconds. It outlives the message on its way, so that the saved one goes on where that left off. */
export class Pace {
  private starts: number[] = [];

  /** Every start up to this many words. New ones follow the last, closer together the more there are. */
  upTo(words: number, now: number): number[] {
    const more = words - this.starts.length;
    if (more > 0) {
      const from = Math.max(now, (this.starts.at(-1) ?? -Infinity) + APART);
      const apart = Math.min(APART, Math.max(0, now + AT_MOST - from) / more);
      for (let i = 0; i < more; i++) this.starts.push(Math.min(from, now + AT_MOST) + i * apart);
    }
    return this.starts.slice(0, words);
  }

  /** The reply is whole: the rest comes quickly. */
  hurry(now: number) {
    const left = (this.starts.at(-1) ?? now) - now;
    if (left > REST) this.starts = this.starts.map((start) => (start > now ? now + ((start - now) * REST) / left : start));
  }
}
