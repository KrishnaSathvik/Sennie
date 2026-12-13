import { z } from "zod";
import { ACTIVITY_KINDS } from "@/lib/activities";
import { db, must, withUser } from "@/lib/server/db";
import { badRequest, GOAL_FIELDS, readAll, toGoal, type GoalRow } from "@/lib/server/patterns";

export const GET = withUser(async (_request, user) => {
  const rows = await readAll<GoalRow>((from, to) =>
    db().from("goals").select(GOAL_FIELDS).eq("user_id", user.id).order("created_at", { ascending: false }).order("id").range(from, to),
  );
  return Response.json(rows.map(toGoal));
});

const Body = z.strictObject({ content: z.string().trim().min(1).max(300), kind: z.enum(ACTIVITY_KINDS).nullish() });

/** Someone who writes a goal down has already said yes to it. */
export const POST = withUser(async (request, user) => {
  const body = Body.safeParse(await request.json().catch(() => null));
  if (!body.success) return badRequest();
  const { content, kind } = body.data;
  // A new guest may have no row yet.
  const { error } = await db().from("users").upsert({ id: user.id }, { onConflict: "id", ignoreDuplicates: true });
  if (error) throw new Error(error.message);
  const row = must(
    await db().from("goals").insert({ user_id: user.id, content, activity_kind: kind ?? null, status: "active" }).select(GOAL_FIELDS).single(),
  );
  return Response.json(toGoal(row as GoalRow));
});
