import { z } from "zod";
import { ACTIVITY_KINDS, FAMILY_OF, isActivityKind, type ActivityKind } from "@/lib/activities";
import { validZone } from "@/lib/dates";
import { db, isUuid, must, withUser } from "@/lib/server/db";
import { badRequest, idForName, notFound, readSection, requeue } from "@/lib/server/patterns";
import { findTurn } from "@/lib/server/turns";
import type { Period } from "@/lib/types";

const PERIODS: Period[] = ["week", "month", "all"];
type Context = { params: Promise<{ id: string }> };

/** Here the segment is a kind, such as singing. Something outside the kinds is other, with its name in ?called=. */
export const GET = withUser<Context>(async (request, user, { params }) => {
  const { id: kind } = await params;
  if (!isActivityKind(kind)) return notFound();
  const asked = new URL(request.url).searchParams;
  const period = PERIODS.find((item) => item === asked.get("period")) ?? "all";
  const section = await readSection(user.id, kind, asked.get("called"), validZone(asked.get("zone")), period);
  return section ? Response.json(section) : notFound();
});

const name = z.string().trim().min(1).max(120).nullable();
const Body = z
  .strictObject({ kind: z.enum(ACTIVITY_KINDS), label: z.string().trim().min(1).max(40).nullable(), target: name, project: name, excluded: z.boolean() })
  .partial()
  .refine((body) => Object.keys(body).length > 0);

/** Here the segment is the id of one activity. */
export const PATCH = withUser<Context>(async (request, user, { params }) => {
  const { id } = await params;
  if (!isUuid(id)) return notFound();
  const body = Body.safeParse(await request.json().catch(() => null));
  if (!body.success) return badRequest();
  const { kind, label, target, project, excluded } = body.data;

  const { data: old, error } = await db()
    .from("activities")
    .select("kind, measure, turn_id, media_assets(id, kind), practice_targets(name), turns!inner(crisis, sensitive)")
    .eq("id", id)
    .eq("user_id", user.id)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!old) return notFound();
  // The untyped client says these are lists. They are single rows.
  const media = old.media_assets as unknown as { id: string; kind: string } | null;
  const oldTarget = old.practice_targets as unknown as { name: string } | null;

  const change: Record<string, unknown> = {};
  if (excluded !== undefined) change.excluded = excluded;
  if (kind) {
    change.kind = kind;
    // Saying that it was practice asks for the numbers. Saying that it was something else takes them away.
    const { crisis, sensitive } = old.turns as unknown as { crisis: boolean; sensitive: boolean };
    change.measure = !crisis && !sensitive && ["music", "speaking"].includes(FAMILY_OF[kind]);
  }
  // The old name belonged to what it was taken for before.
  if (label !== undefined || kind) change.label = label ?? null;
  if (project !== undefined) change.project_id = project && (await idForName("projects", { user_id: user.id }, project));
  if (target !== undefined || kind) {
    // A target belongs to a kind, so a new kind needs its own one of the same name.
    const wanted = target === undefined ? (oldTarget?.name ?? null) : target;
    change.target_id = wanted && (await idForName("practice_targets", { user_id: user.id, kind: kind ?? (old.kind as ActivityKind) }, wanted));
  }
  const corrected = kind !== undefined || target !== undefined || project !== undefined;
  if (corrected || label !== undefined) change.corrected = true;

  must(await db().from("activities").update(change).eq("id", id).eq("user_id", user.id).select("id"));
  if (old.measure && change.measure === false) {
    must(await db().from("measurements").delete().eq("activity_id", id).eq("user_id", user.id).select("activity_id"));
    const left = media && must(await db().from("activities").select("id").eq("media_id", media.id).eq("measure", true).limit(1));
    if (left && left.length === 0) must(await db().from("analysis_runs").delete().eq("media_id", media.id).eq("user_id", user.id).select("id"));
  }
  if ((corrected || excluded === false) && media && media.kind !== "image") await requeue(user.id, [{ id: media.id, turnId: old.turn_id }]);

  const activity = (await findTurn(old.turn_id, user.id))?.turn.activities.find((item) => item.id === id);
  return activity ? Response.json(activity) : notFound();
});
