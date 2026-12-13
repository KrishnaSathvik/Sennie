import { z } from "zod";
import { isUuid, withUser } from "@/lib/server/db";
import { badRequest, notFound, requeue } from "@/lib/server/patterns";
import { findTurn } from "@/lib/server/turns";

const Body = z.strictObject({ turnId: z.string().refine(isUuid) });

export const POST = withUser(async (request, user) => {
  const body = Body.safeParse(await request.json().catch(() => null));
  if (!body.success) return badRequest();
  const found = await findTurn(body.data.turnId, user.id);
  if (!found) return notFound();
  const recordings = found.turn.media.filter((media) => media.kind !== "image");
  return Response.json({ queued: await requeue(user.id, recordings.map(({ id }) => ({ id, turnId: found.turn.id }))) });
});
