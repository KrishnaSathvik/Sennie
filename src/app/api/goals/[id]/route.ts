import { z } from "zod";
import { db, isUuid, must, withUser } from "@/lib/server/db";
import { declineGoal } from "@/lib/server/memories";
import { badRequest, GOAL_FIELDS, notFound, toGoal, type GoalRow } from "@/lib/server/patterns";

type Context = { params: Promise<{ id: string }> };

const Body = z
  .strictObject({ status: z.enum(["active", "done"]), content: z.string().trim().min(1).max(300) })
  .partial()
  .refine((body) => Object.keys(body).length > 0);

export const PATCH = withUser<Context>(async (request, user, { params }) => {
  const { id } = await params;
  if (!isUuid(id)) return notFound();
  const body = Body.safeParse(await request.json().catch(() => null));
  if (!body.success) return badRequest();
  const { status, content } = body.data;
  const change = {
    ...(content && { content }),
    ...(status && { status, done_at: status === "done" ? new Date().toISOString() : null }),
  };
  const [row] = must(await db().from("goals").update(change).eq("id", id).eq("user_id", user.id).select(GOAL_FIELDS));
  return row ? Response.json(toGoal(row as GoalRow)) : notFound();
});

export const DELETE = withUser<Context>(async (_request, user, { params }) => {
  const { id } = await params;
  if (!isUuid(id)) return notFound();
  const gone = must(await db().from("goals").delete().eq("id", id).eq("user_id", user.id).select("content")) as { content: string }[];
  if (gone.length > 0) await declineGoal(user.id, gone[0].content);
  return gone.length ? Response.json({ deleted: true }) : notFound();
});
