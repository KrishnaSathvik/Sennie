import "server-only";
import { createHmac } from "node:crypto";
import type { MediaKind } from "@/lib/types";

const number = (name: string, usual: number) => Number(process.env[name] ?? usual);
const usd = (amount: number) => Math.round(amount * 1_000_000);

/** Per day. Networks get more room because phones on one carrier or in one office can share an address. */
export const limits = () => ({
  person: { turns: number("LILT_DAILY_TURNS", 40), micro_usd: usd(number("LILT_DAILY_USD", 2)) },
  network: { turns: number("LILT_NETWORK_DAILY_TURNS", 200), micro_usd: usd(number("LILT_NETWORK_DAILY_USD", 8)) },
  app: { turns: number("LILT_APP_DAILY_TURNS", 2000), micro_usd: usd(number("LILT_APP_DAILY_USD", 100)) },
});

/** A careful guess, held back before the work starts and swapped for the real cost after. */
export function reserve(media: { kind: MediaKind; seconds: number }[]): number {
  const perMinute = { audio: 0.01, video: 0.15, image: 0 };
  return usd(media.reduce((sum, item) => sum + (item.kind === "image" ? 0.02 : (item.seconds / 60) * perMinute[item.kind]), 0.08));
}

export const MEDIA_LIMITS: Record<MediaKind, { types: string[]; bytes: number; seconds: number }> = {
  audio: { types: ["audio/mp4", "audio/webm", "audio/mpeg", "audio/wav", "audio/ogg"], bytes: 36_000_000, seconds: 20 * 60 },
  video: { types: ["video/mp4", "video/webm", "video/quicktime"], bytes: 52_428_800, seconds: 5 * 60 },
  image: { types: ["image/jpeg", "image/png", "image/webp"], bytes: 10_485_760, seconds: 0 },
};

/** A keyed hash of today's date and the caller's address. Vercel sets x-real-ip itself, so it cannot be faked there. */
export function networkOf(request: Request): string {
  const day = new Date().toISOString().slice(0, 10);
  return createHmac("sha256", process.env.SUPABASE_SECRET_KEY!)
    .update(`${day} ${request.headers.get("x-real-ip") ?? "unknown"}`)
    .digest("hex");
}
