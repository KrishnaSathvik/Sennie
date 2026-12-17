const BADGE = "https://api.producthunt.com/widgets/embed-image/v1/featured.svg?post_id=1366545&theme=";

/** The Product Hunt badge, with its count. Fetched here, so that opening the landing page tells Product Hunt nothing about who did. */
export async function GET(_: Request, { params }: { params: Promise<{ theme: string }> }) {
  const { theme } = await params;
  if (theme !== "light" && theme !== "dark") return new Response(null, { status: 404 });
  const badge = await fetch(BADGE + theme, { next: { revalidate: 600 }, signal: AbortSignal.timeout(5000) }).catch(() => null);
  if (!badge?.ok || !badge.headers.get("content-type")?.startsWith("image/svg+xml")) return new Response(null, { status: 502 });
  return new Response(await badge.text(), {
    // Someone else's picture on our own address: opened by itself, it may not run or load anything.
    headers: { "Content-Type": "image/svg+xml", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox", "X-Content-Type-Options": "nosniff", "Cache-Control": "public, max-age=600, s-maxage=600, stale-while-revalidate=86400" },
  });
}
