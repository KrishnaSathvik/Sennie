import "server-only";

/**
 * Where paid services live. Outside production scripts/dev.mjs says where: the real services through a gate that
 * limits what they cost (npm run dev), or the free stand-in (npm run dev:test). There is no going from one to the other.
 */
function base(name: "OPENAI_BASE_URL" | "CONTEXT_DEV_BASE_URL", live: string): string {
  const set = process.env[name];
  if (set) return set;
  if (process.env.NODE_ENV === "production") return live;
  throw new Error(`${name} is not set. Start Lilt with npm run dev, or npm run dev:test for the stand-in.`);
}

async function call(service: string, url: string, key: string | undefined, body: BodyInit | object | null, init: RequestInit): Promise<Response> {
  if (!key) throw new Error(`The ${service} key is not set`);
  const raw = body === null || body instanceof FormData;
  const response = await fetch(url, {
    method: "POST",
    ...init,
    headers: { authorization: `Bearer ${key}`, ...(raw ? {} : { "content-type": "application/json" }) },
    body: raw ? body : JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`${service} ${response.status}: ${(await response.text()).slice(0, 300)}`);
  return response;
}

export const openai = (path: string, body: FormData | object | null, init: RequestInit = {}) =>
  call("OpenAI", `${base("OPENAI_BASE_URL", "https://api.openai.com/v1")}/${path}`, process.env.OPENAI_API_KEY, body, init);

export const contextDev = (path: string, body: object, init: RequestInit = {}) =>
  call("Context.dev", `${base("CONTEXT_DEV_BASE_URL", "https://api.context.dev/v1")}/${path}`, process.env.CONTEXT_DEV_API_KEY, body, init);
