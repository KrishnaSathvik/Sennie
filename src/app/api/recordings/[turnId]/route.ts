import { METRICS } from "@/lib/metrics";
import { comparableTurns, usable } from "@/lib/patterns";
import { db, isUuid, must, withUser } from "@/lib/server/db";
import { insightsOn, notFound, readTurns } from "@/lib/server/patterns";
import { findTurn } from "@/lib/server/turns";
import type { Artifacts, RecordingView } from "@/lib/types";

type Run = { media_id: string; status: NonNullable<RecordingView["analysis"]>; artifacts: Artifacts };

export const GET = withUser<{ params: Promise<{ turnId: string }> }>(async (_request, user, { params }) => {
  const { turnId } = await params;
  const found = isUuid(turnId) ? await findTurn(turnId, user.id) : null;
  if (!found) return notFound();
  const insights = await insightsOn(user.id);
  const turns = await readTurns(user.id, insights);
  const turn = turns.find((item) => item.id === turnId);
  if (!turn) return notFound();
  const runs: Run[] = insights
    ? must(await db().from("analysis_runs").select("media_id, status, artifacts").eq("user_id", user.id).eq("turn_id", turnId))
    : [];

  const view: RecordingView = {
    turn: found.turn,
    // With several recordings, whatever is still to come is said first.
    analysis: (["running", "queued", "failed", "done"] as const).find((status) => runs.some((run) => run.status === status)) ?? null,
    artifacts: Object.fromEntries(runs.filter((run) => run.status === "done").map((run) => [run.media_id, run.artifacts])),
    measurements: turn.activities
      .filter((activity) => !activity.excluded)
      .map((activity) => ({
        activityId: activity.id,
        items: usable(activity).map(({ referenceId: _, ...item }) => ({ ...item, label: METRICS[item.metric].label })),
      }))
      .filter((activity) => activity.items.length > 0),
    moments: [...turn.moments].sort((a, b) => a.startMs - b.startMs),
    comparable: comparableTurns(turn, turns),
  };
  return Response.json(view);
});
