import "server-only";
import type { Spent } from "@/lib/server/astra";
import { contextDev } from "@/lib/server/services";

export type Found = { url: string; title: string; publisher: string; excerpt: string | null };
/** One visit to the web. passages are what Astra reads, found is what is kept and shown. */
export type Visit = { query: string; credits: number; found: Found[]; passages: string[] };

type Result = { url: string; title: string; description: string; highlights?: { highlights: string[] | null } };
type Page = { markdown?: { data?: string | null; success?: boolean }; metadata?: { title?: string | null }; key_metadata?: { credits_consumed?: number } };

const MOST_OF_A_PAGE = 12_000;

const publisherOf = (url: string) => new URL(url).hostname.replace(/^www\./, "");

// Our own estimate of a credit. The real price depends on the plan.
const spend = (credits: number, onSpent: (spent: Spent) => void) => onSpent({ service: "context.dev", input: credits, output: 0, microUsd: credits * 2000 });

/** Searches the web. Only the query leaves Lilt, never a recording or a conversation. */
export async function research(query: string, onSpent: (spent: Spent) => void): Promise<Visit> {
  const short = query.trim().slice(0, 200);
  const response = await contextDev(
    "web/search",
    { query: short, numResults: 5, highlightsOptions: { enabled: true, maxCharacters: 1500 } },
    { signal: AbortSignal.timeout(20_000) },
  );
  const body: { results: Result[]; key_metadata?: { credits_consumed?: number } } = await response.json();
  const credits = body.key_metadata?.credits_consumed ?? 2;
  spend(credits, onSpent);
  const results = body.results.filter((item) => /^https?:\/\//.test(item.url)).slice(0, 5);
  const passage = (item: Result) => item.highlights?.highlights?.join(" ") || item.description;
  return {
    query: short,
    credits,
    found: results.map((item) => ({
      url: item.url,
      title: item.title.slice(0, 200),
      publisher: publisherOf(item.url),
      excerpt: passage(item).replace(/\s+/g, " ").slice(0, 300) || null,
    })),
    passages: results.map((item) => passage(item).slice(0, 1500)),
  };
}

/** Reads one page they gave the address of. Context.dev opens it, so our own server never does. */
export async function readPage(url: string, onSpent: (spent: Spent) => void): Promise<Visit> {
  const response = await contextDev("web/scrape", { url, formats: { markdown: true }, sharedParams: { mainContentOnly: true } }, { signal: AbortSignal.timeout(45_000) });
  const page: Page = await response.json();
  const credits = page.key_metadata?.credits_consumed ?? 1;
  spend(credits, onSpent);
  const text = page.markdown?.data?.trim();
  if (!text) throw new Error("the page had no text");
  const publisher = publisherOf(url);
  return {
    query: url.slice(0, 200),
    credits,
    found: [{ url, title: (page.metadata?.title?.trim() || publisher).slice(0, 200), publisher, excerpt: text.replace(/\s+/g, " ").slice(0, 300) }],
    passages: [text.length > MOST_OF_A_PAGE ? `${text.slice(0, MOST_OF_A_PAGE)}\n(The page goes on. You only have this much.)` : text],
  };
}
