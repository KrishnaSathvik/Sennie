import "server-only";
import { Refused } from "@/lib/refused";

/**
 * Where paid services live. Outside production scripts/dev.mjs says where: the real services through a gate that
 * limits what they cost (npm run dev), or the free stand-in (npm run dev:test). There is no going from one to the other.
 * In production only the real ones: a leftover setting must never make a pretend answer look real.
 */
function base(name: "OPENAI_BASE_URL" | "CONTEXT_DEV_BASE_URL", live: string): string {
  const set = process.env[name]?.replace(/\/+$/, "");
  if (process.env.NODE_ENV === "production") {
    if (set && set !== live) throw new Error(`${name} must not be set in production`);
    return live;
  }
  if (set) return set;
  throw new Error(`${name} is not set. Start Sennie with npm run dev, or npm run dev:test for the stand-in.`);
}

const openaiBase = () => base("OPENAI_BASE_URL", "https://api.openai.com/v1");

async function call(service: string, url: string, key: string | undefined, body: BodyInit | object | null, init: RequestInit): Promise<Response> {
  if (!key) throw new Error(`The ${service} key is not set`);
  const raw = body === null || body instanceof FormData;
  const response = await fetch(url, {
    method: "POST",
    ...init,
    headers: { authorization: `Bearer ${key}`, ...(raw ? {} : { "content-type": "application/json" }) },
    body: raw ? body : JSON.stringify(body),
  });
  if (!response.ok) throw new Refused(service, response.status, (await response.text()).slice(0, 300));
  return response;
}

export const openai = (path: string, body: FormData | object | null, init: RequestInit = {}) => call("OpenAI", `${openaiBase()}/${path}`, process.env.OPENAI_API_KEY, body, init);

export const contextDev = (path: string, body: object, init: RequestInit = {}) =>
  call("Context.dev", `${base("CONTEXT_DEV_BASE_URL", "https://api.context.dev/v1")}/${path}`, process.env.CONTEXT_DEV_API_KEY, body, init);

/** An open line to a model that speaks. Opening it costs nothing. */
export const openaiLine = (model: string) => lineTo(`realtime?model=${encodeURIComponent(model)}`);

/** The server's own line into a live call that is going on. */
export const openaiCall = (session: string) => lineTo(`live/sessions/${encodeURIComponent(session)}/attach`);

function lineTo(path: string): WebSocket {
  if (!process.env.OPENAI_API_KEY) throw new Error("The OpenAI key is not set");
  const url = `${openaiBase().replace(/^http/, "ws")}/${path}`;
  // Node's own WebSocket takes headers. The browser's, which the types describe, does not.
  return new WebSocket(url, { headers: { authorization: `Bearer ${process.env.OPENAI_API_KEY}` } } as unknown as string[]);
}
