import "server-only";
import { createClient, type User } from "@supabase/supabase-js";

function env(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

let client: ReturnType<typeof connect> | undefined;

function connect() {
  return createClient(env("NEXT_PUBLIC_SUPABASE_URL"), env("SUPABASE_SECRET_KEY"), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

/** Full access. Every query made with this must filter by the signed-in user. */
export function db() {
  return (client ??= connect());
}

export async function userFromToken(token: string): Promise<User | null> {
  const { data } = await db().auth.getUser(token);
  return data.user;
}

type Handler<C> = (request: Request, user: User, context: C) => Promise<Response>;

/** Wraps a route so it only runs for a real session. */
export function withUser<C = unknown>(handler: Handler<C>) {
  return async (request: Request, context: C): Promise<Response> => {
    const token = request.headers.get("authorization")?.replace(/^Bearer /, "");
    const user = token ? await userFromToken(token) : null;
    if (!user) return Response.json({ error: "signed-out" }, { status: 401 });
    return handler(request, user, context);
  };
}

export function must<T>({ data, error }: { data: T; error: { message: string } | null }): NonNullable<T> {
  if (error) throw new Error(error.message);
  return data as NonNullable<T>;
}

export const isUuid = (value: unknown): value is string =>
  typeof value === "string" && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
