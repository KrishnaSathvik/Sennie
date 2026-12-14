import { Refused } from "./refused.ts";
import type { MediaKind } from "./types.ts";

// What things can cost, in millionths of a dollar, and how it is held back. Before any paid call the most it could cost is
// taken out of the day's money, and what was not used goes back after. All limits can be changed without a deploy of code.

/** Per day, in turns and dollars. Networks get more room because phones on one carrier or in one office can share an address. */
export const DAILY = { person: { turns: 40, usd: 0.5 }, network: { turns: 200, usd: 4 }, app: { turns: 2000, usd: 10 } };
/** At the same time: messages for one person, and everything that asks the AI for everyone. */
export const AT_ONCE = { person: 1, app: 5 };
/** Video is shorter: OpenAI publishes no most for what watching it costs, and by our own estimate five minutes would be more than a person's day. */
export const MEDIA_SECONDS: Record<MediaKind, number> = { audio: 5 * 60, video: 60, image: 0 };

// Astra: $8 for a million tokens in, $10 for what it also writes to its cache, $40 out.
const ASTRA_IN = 10;
const ASTRA_OUT = 40;
// Sound is 20 tokens a second. A photo is at most 3,000 tokens as we send it. Video is our own estimate, not a published most.
const AUDIO_SECOND = 20 * ASTRA_IN;
const PHOTO = 3000 * ASTRA_IN;
const VIDEO = { once: 50_000, second: 2500 };

/** `fixed` is our own English, about 4 bytes a token. `free` is anything, which can be 2 or 3. Both counted on the safe side. */
export type Asked = { fixed: number; free: number; media: { kind: MediaKind; seconds: number }[]; most: number };

export function costOf({ fixed, free, media, most }: Asked): number {
  const heard = media.reduce((sum, { kind, seconds }) => sum + (kind === "image" ? PHOTO : kind === "audio" ? seconds * AUDIO_SECOND : VIDEO.once + seconds * VIDEO.second), 0);
  return Math.ceil((fixed / 3 + free / 2) * ASTRA_IN + heard + most * ASTRA_OUT);
}

/** The most tokens Astra may write, its thinking included. The longest real answer to a message so far was 974. */
export const astraMost = (what: "listen" | "reply" | "long reply", seconds = 0) => ({ listen: 2500 + Math.ceil(seconds * 5), reply: 2500, "long reply": 4000 })[what];
/** Made things: what it may use when the day allows it, then less. The largest real one so far took about 4,500. */
export const MAKE_MOST = [8000, 5000, 3500];

/** A first guess for a message, before its background is known. The real most is held back just before each call. */
export const holdFor = (media: Asked["media"]) => costOf({ fixed: 20_000, free: 8000, media, most: astraMost("listen", spokenSeconds(media)) });
export const spokenSeconds = (media: Asked["media"]) => media.reduce((sum, item) => sum + (item.kind === "image" ? 0 : item.seconds), 0);

// The voice: 20 tokens for a second of speech at $20 a million, and the words we give it at $0.60.
const VOICE_OUT = 20;
/** Slow speech is about 1.6 tokens a letter. Counted in bytes, because other scripts say more with each letter. */
export const voiceMost = (words: string) => Math.min(4096, Math.ceil(new TextEncoder().encode(words).length * 2.5) + 300);
export const voiceCost = (words: string) => voiceMost(words) * VOICE_OUT + Math.ceil((1200 + words.length) * 0.6);

/** One picture, one file made by code, one visit to the web. */
export const PICTURE_MOST = 60_000;
export const FILE_MOST = { tokens: 5000, container: 30_000 };
/** One container's work can read its own output back, so more goes in than we wrote. */
export const fileCost = (bytes: number) => costOf({ fixed: 0, free: bytes + 30_000, media: [], most: FILE_MOST.tokens }) + FILE_MOST.container;
export const CREDIT = 2000;
export const WEB_MOST = 5 * CREDIT;

export type Spent = { service: string; input: number; output: number; microUsd: number };

/** The day's money would not cover the most this could cost, so it was not asked for. */
export class OverLimit extends Error {
  constructor() {
    super("today's money does not cover this");
  }
}

/** The money of one piece of work. Every paid call goes through `pay`. */
export class Purse {
  readonly spent: Spent[] = [];
  private held: number;
  private running = 0;
  private line: Promise<unknown> = Promise.resolve();
  private readonly more: (total: number) => Promise<boolean>;

  /** `more` raises what the database holds back for this work, and says whether the day allows it. */
  constructor(held: number, more: (total: number) => Promise<boolean>) {
    this.held = held;
    this.more = more;
  }

  total(): number {
    return this.spent.reduce((sum, item) => sum + item.microUsd, 0);
  }

  /** Holds back enough for this much more. One at a time, so that calls side by side are added up. */
  room(most: number): Promise<boolean> {
    return this.inLine(() => this.enough(most));
  }

  async pay<T>(service: string, most: number, work: (report: (spent: Spent) => void) => Promise<T>): Promise<T> {
    await this.inLine(async () => {
      if (!(await this.enough(most))) throw new OverLimit();
      this.running += most;
    });
    let reported = false;
    let free = false;
    try {
      return await work((spent) => {
        reported = true;
        this.spent.push(spent);
      });
    } catch (error) {
      free = error instanceof Refused;
      throw error;
    } finally {
      this.running -= most;
      // It may have been done and paid for without us hearing about it.
      if (!reported && !free) this.spent.push({ service: `${service} (not reported)`, input: 0, output: 0, microUsd: most });
    }
  }

  private async enough(most: number): Promise<boolean> {
    const total = Math.ceil(this.total() + this.running + most);
    if (total <= this.held) return true;
    if (!(await this.more(total))) return false;
    this.held = total;
    return true;
  }

  private inLine<T>(work: () => Promise<T>): Promise<T> {
    const turn = this.line.then(work);
    this.line = turn.catch(() => {});
    return turn;
  }
}
