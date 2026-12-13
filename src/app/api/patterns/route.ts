import { after } from "next/server";
import { validZone } from "@/lib/dates";
import { withUser } from "@/lib/server/db";
import { networkOf } from "@/lib/server/limits";
import { badRequest, readPatterns } from "@/lib/server/patterns";
import { refreshReflection } from "@/lib/server/reflections";

export const maxDuration = 60;

export const GET = withUser(async (request, user) => {
  const params = new URL(request.url).searchParams;
  const period = params.get("period") ?? "week";
  if (period !== "week" && period !== "month" && period !== "year") return badRequest();
  const view = await readPatterns(user.id, period, validZone(params.get("zone")));
  after(() => refreshReflection(user.id, networkOf(request), view).catch((error) => console.error("reflection", error.message)));
  return Response.json(view);
});
