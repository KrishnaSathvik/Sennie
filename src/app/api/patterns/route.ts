import { addDays, localMoment, validZone } from "@/lib/dates";
import { buildPatterns, ENOUGH_TALKS, type PatternTurn } from "@/lib/patterns";
import { samplePatterns } from "@/lib/sample";
import { db, must, withUser } from "@/lib/server/db";

export const GET = withUser(async (request, user) => {
  const today = localMoment(validZone(new URL(request.url).searchParams.get("zone"))).day;
  const rows = must(
    await db()
      .from("turns")
      .select(
        "id, local_day, local_hour, seconds, tone_reads!inner(lightness, mismatch_quote, mismatch_note, mismatch_at_seconds), turn_topics(name, effect)",
      )
      .eq("user_id", user.id)
      .gte("local_day", addDays(today, -31))
      .order("created_at", { ascending: false })
      .limit(1000),
  );
  if (rows.length < ENOUGH_TALKS) return Response.json(samplePatterns(today));
  const turns = rows.map((row): PatternTurn => {
    // One tone read per turn, so PostgREST returns an object. The untyped client says array.
    const tone = row.tone_reads as unknown as {
      lightness: number;
      mismatch_quote: string | null;
      mismatch_note: string | null;
      mismatch_at_seconds: number | null;
    };
    return {
      id: row.id,
      day: row.local_day,
      hour: row.local_hour,
      seconds: row.seconds,
      lightness: tone.lightness,
      topics: row.turn_topics as PatternTurn["topics"],
      mismatch: tone.mismatch_quote
        ? { quote: tone.mismatch_quote, note: tone.mismatch_note ?? "", atSeconds: tone.mismatch_at_seconds ?? 0 }
        : null,
    };
  });
  return Response.json(buildPatterns(turns, today));
});
