import "server-only";
import { createHmac } from "node:crypto";
import { AT_ONCE, DAILY, MEDIA_SECONDS } from "@/lib/budget";
import type { MediaKind } from "@/lib/types";

const number = (name: string, usual: number) => Number(process.env[name] ?? usual);
const day = (name: string, { turns, usd }: { turns: number; usd: number }) => ({
  turns: number(`LILT_${name}DAILY_TURNS`, turns),
  micro_usd: Math.round(number(`LILT_${name}DAILY_USD`, usd) * 1_000_000),
});

/** What the database holds everyone to. The usual numbers are in src/lib/budget.ts, and any of them can be set by name. */
export const limits = () => ({
  person: day("", DAILY.person),
  network: day("NETWORK_", DAILY.network),
  app: day("APP_", DAILY.app),
  at_once: { person: AT_ONCE.person, app: number("LILT_AT_ONCE", AT_ONCE.app) },
});

export const MEDIA_LIMITS: Record<MediaKind, { types: string[]; bytes: number; seconds: number }> = {
  audio: { types: ["audio/mp4", "audio/webm", "audio/mpeg", "audio/wav", "audio/ogg"], bytes: 36_000_000, seconds: MEDIA_SECONDS.audio },
  video: { types: ["video/mp4", "video/webm", "video/quicktime"], bytes: 52_428_800, seconds: MEDIA_SECONDS.video },
  image: { types: ["image/jpeg", "image/png", "image/webp"], bytes: 10_485_760, seconds: 0 },
};
/** Stopping at the limit takes a moment, and phones round. */
export const GRACE_SECONDS = 5;

/** A keyed hash of today's date and the caller's address. Vercel sets x-real-ip itself, so it cannot be faked there. */
export function networkOf(request: Request): string {
  const day = new Date().toISOString().slice(0, 10);
  return createHmac("sha256", process.env.SUPABASE_SECRET_KEY!)
    .update(`${day} ${request.headers.get("x-real-ip") ?? "unknown"}`)
    .digest("hex");
}
