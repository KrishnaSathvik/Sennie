import { validZone } from "@/lib/dates";
import { withUser } from "@/lib/server/db";
import { badRequest, readPatterns } from "@/lib/server/patterns";

export const GET = withUser(async (request, user) => {
  const params = new URL(request.url).searchParams;
  const period = params.get("period") ?? "week";
  if (period !== "week" && period !== "month" && period !== "all") return badRequest();
  return Response.json(await readPatterns(user.id, period, validZone(params.get("zone"))));
});
