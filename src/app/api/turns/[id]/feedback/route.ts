import { z } from "zod";
import { db, isUuid, must, withUser } from "@/lib/server/db";
import { findTurn } from "@/lib/server/turns";

const bodySchema = z.object({ helpful: z.boolean(), note: z.string().trim().max(1000).default("") });

export const POST = withUser<{ params: Promise<{ id: string }> }>(async (request, user, { params }) => {
  const { id } = await params;
  const body = bodySchema.safeParse(await request.json().catch(() => null));
  if (!body.success) return Response.json({ error: "bad-request" }, { status: 400 });
  if (!isUuid(id) || !(await findTurn(id, user.id))) return Response.json({ error: "not-found" }, { status: 404 });
  must(await db().from("feedback").upsert({ turn_id: id, user_id: user.id, ...body.data }).select("turn_id"));
  return Response.json({ helpful: body.data.helpful });
});
