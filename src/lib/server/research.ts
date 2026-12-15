import "server-only";
import { CREDIT, WEB_MOST } from "@/lib/budget";
import { within, type Means } from "@/lib/server/money";
import { contextDev } from "@/lib/server/services";

export type Found = { url: string; title: string; publisher: string; excerpt: string | null };
/** One visit to the web. passages are what Astra reads, found is what is kept and shown. */
export type Visit = { query: string; credits: number; found: Found[]; passages: string[] };

type Result = { url: string; title: string; description: string; highlights?: { highlights: string[] | null } };
type Page = { markdown?: { data?: string | null; success?: boolean }; metadata?: { title?: string | null }; key_metadata?: { credits_consumed?: number } };

const MOST_OF_A_PAGE = 12_000;

const publisherOf = (url: string) => new URL(url).hostname.replace(/^www\./, "");

/** One call. The price of a credit is our own estimate: the real one depends on the plan. */
async function visit<T extends { key_metadata?: { credits_consumed?: number } }>({ purse, until }: Means, path: string, ask: object, usual: number, patience: number): Promise<{ body: T; credits: number }> {
  return purse.pay("context.dev", WEB_MOST, async (report) => {
    const response = await contextDev(path, ask, { signal: within(until, patience) });
    const body = (await response.json()) as T;
    const credits = body.key_metadata?.credits_consumed ?? usual;
    report({ service: "context.dev", input: credits, output: 0, microUsd: credits * CREDIT });
    return { body, credits };
  });
}

/** Searches the web. Only the query leaves Sennie, never a recording or a conversation. */
export async function research(query: string, means: Means): Promise<Visit> {
  const short = query.trim().slice(0, 200);
  type Results = { results: Result[]; key_metadata?: { credits_consumed?: number } };
  const { body, credits } = await visit<Results>(means, "web/search", { query: short, numResults: 5, highlightsOptions: { enabled: true, maxCharacters: 1500 } }, 2, 20_000);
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
export async function readPage(url: string, means: Means): Promise<Visit> {
  const { body: page, credits } = await visit<Page>(means, "web/scrape", { url, formats: { markdown: true }, sharedParams: { mainContentOnly: true } }, 1, 45_000);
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
