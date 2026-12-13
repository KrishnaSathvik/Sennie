import { db, withUser } from "@/lib/server/db";

const RECENT = 14 * 24 * 60 * 60 * 1000;

/** A first line from the last talk that left one, or null. */
export const GET = withUser(async (_request, user) => {
  const { data, error } = await db()
    .from("turns")
    .select("opener, created_at, crisis, users!inner(memory_enabled)")
    .eq("user_id", user.id)
    .eq("users.memory_enabled", true)
    .gte("created_at", new Date(Date.now() - RECENT).toISOString())
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data?.opener || data.crisis) return Response.json(null);
  return Response.json({ text: data.opener, at: data.created_at });
});
