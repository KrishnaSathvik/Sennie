import { z } from "zod";
import { compare } from "@/lib/patterns";
import { isUuid, withUser } from "@/lib/server/db";
import { badRequest, insightsOn, notFound, readTurnsById } from "@/lib/server/patterns";

const Body = z.strictObject({ first: z.string().refine(isUuid), latest: z.string().refine(isUuid) });

export const POST = withUser(async (request, user) => {
  const body = Body.safeParse(await request.json().catch(() => null));
  if (!body.success) return badRequest();
  const { first, latest } = body.data;
  const turns = await readTurnsById(user.id, await insightsOn(user.id), [first, latest]);
  const [a, b] = [first, latest].map((id) => turns.find((turn) => turn.id === id.toLowerCase()));
  if (!a || !b) return notFound();
  const comparison = compare(a, b);
  return comparison ? Response.json(comparison) : Response.json({ error: "not-comparable" }, { status: 422 });
});
