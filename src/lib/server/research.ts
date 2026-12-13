import "server-only";
import type { Spent } from "@/lib/server/astra";
import { contextDev } from "@/lib/server/services";

export type Found = { url: string; title: string; publisher: string; excerpt: string | null };

type Result = { url: string; title: string; description: string; highlights?: { highlights: string[] | null } };

/** Searches the web. Only the query leaves Lilt, never a recording or a conversation. */
export async function research(query: string, onSpent: (spent: Spent) => void): Promise<{ query: string; credits: number; found: Found[]; passages: string[] }> {
  const short = query.trim().slice(0, 200);
  const response = await contextDev(
    "web/search",
    { query: short, numResults: 5, highlightsOptions: { enabled: true, maxCharacters: 1500 } },
    { signal: AbortSignal.timeout(20_000) },
  );
  const body: { results: Result[]; key_metadata?: { credits_consumed?: number } } = await response.json();
  const credits = body.key_metadata?.credits_consumed ?? 2;
  // Our own estimate of a credit. The real price depends on the plan.
  onSpent({ service: "context.dev", input: credits, output: 0, microUsd: credits * 2000 });
  const results = body.results.filter((item) => /^https?:\/\//.test(item.url)).slice(0, 5);
  const passage = (item: Result) => item.highlights?.highlights?.join(" ") || item.description;
  return {
    query: short,
    credits,
    found: results.map((item) => ({
      url: item.url,
      title: item.title.slice(0, 200),
      publisher: new URL(item.url).hostname.replace(/^www\./, ""),
      excerpt: passage(item).replace(/\s+/g, " ").slice(0, 300) || null,
    })),
    passages: results.map((item) => passage(item).slice(0, 1500)),
  };
}
