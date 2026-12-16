import "server-only";
import { LIVE_SECOND } from "@/lib/budget";
import { db } from "@/lib/server/db";
import { limits } from "@/lib/server/limits";
import { nowInWords, type Now } from "@/lib/server/prompts/product";

/** What the request already knows about them, so that nothing is read twice. */
export type Settings = Pick<Now, "memory" | "measuring" | "guest">;

/** What Sennie is told about the app at this moment. `held` is what this very work holds back of today's money, which is not used yet. */
export async function appNow(settings: Settings, { userId, isPrivate, message, zone, held }: { userId: string; isPrivate: boolean; message: Now["message"]; zone: string; held: number }): Promise<string> {
  const today = new Date().toISOString().slice(0, 10); // The limits count days in UTC.
  const { data, error } = await db().from("daily_usage").select("turns, micro_usd").eq("user_id", userId).eq("day", today).maybeSingle();
  if (error) throw new Error(error.message);
  const { person } = limits();
  const left = person.micro_usd - Math.max(0, (data?.micro_usd ?? 0) - held);
  return nowInWords({
    ...settings,
    message,
    isPrivate,
    used: data?.turns ?? 0,
    most: person.turns,
    callMinutes: Math.max(0, Math.floor(left / LIVE_SECOND / 60)),
    resets: new Intl.DateTimeFormat("en-US", { timeZone: zone, timeStyle: "short" }).format(new Date(Date.parse(today) + 86_400_000)),
  });
}
