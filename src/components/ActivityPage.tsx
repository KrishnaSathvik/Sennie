"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Example } from "@/components/charts";
import { BackIcon } from "@/components/icons";
import { ExampleNote, Periods, PERIODS, readPatterns, Waiting } from "@/components/PatternsApp";
import { Shell } from "@/components/Shell";
import { Detail } from "@/components/widgets";
import { FAMILY_OF, nameOf, type ActivityKind } from "@/lib/activities";
import { api } from "@/lib/client/session";
import type { PatternSection, Period } from "@/lib/types";

type Span = Period | "all";
const SPANS: Span[] = [...PERIODS, "all"];
const EMPTY: Record<Span, string> = { week: "Nothing in the last 7 days.", month: "Nothing this month.", year: "Nothing this year.", all: "Nothing here yet. It fills in as you share more." };

type Found = { span: Span; section: PatternSection | null; sample: boolean };

async function load(kind: ActivityKind, called: string | null, span: Span): Promise<Found> {
  const query = new URLSearchParams({ zone: Intl.DateTimeFormat().resolvedOptions().timeZone, ...(span === "all" ? {} : { period: span }), ...(called && { called }) });
  const response = await api(`activities/${kind}?${query}`);
  if (response.ok) return { span, section: await response.json(), sample: false };
  if (response.status !== 404 && response.status !== 401) throw new Error(String(response.status));
  // Either there is none of this, or nothing at all yet. Then the example goes on here.
  const view = await readPatterns(span === "all" ? "week" : span);
  return { span, section: view.sample ? (view.sections.find((item) => item.kind === kind) ?? null) : null, sample: view.sample };
}

/** One activity, in a period or over all time. */
export function ActivityPage({ kind }: { kind: ActivityKind }) {
  const router = useRouter();
  const params = useSearchParams();
  const asked = params.get("period");
  const called = kind === "other" ? params.get("called") : null;
  const span = SPANS.find((item) => item === asked) ?? "all";
  const [found, setFound] = useState<Found | "failed" | null>(null);
  useEffect(() => {
    let active = true;
    load(kind, called, span).then((next) => active && setFound(next), () => active && setFound("failed"));
    return () => {
      active = false;
    };
  }, [kind, called, span]);

  const stale = found !== null && found !== "failed" && found.span !== span;
  return (
    <Shell>
      <main className="page" data-family={FAMILY_OF[kind]}>
        <div>
          <Link className="link back-link" href={span === "all" ? "/patterns" : `/patterns?period=${span}`}>
            <BackIcon /> Patterns
          </Link>
          <h1>{nameOf({ kind, label: called })}</h1>
          <Periods options={SPANS} chosen={span} onChoose={(item) => router.replace(`/patterns/${kind}?${new URLSearchParams({ period: item, ...(called && { called }) })}`, { scroll: false })} />
          {found === "failed" ? (
            <p className="lead">That did not load. Check your connection and open this page again.</p>
          ) : found ? (
            <Example.Provider value={found.sample}>
              <div style={{ opacity: stale ? 0.5 : 1 }} aria-busy={stale} key={found.span}>
                {found.sample ? <ExampleNote /> : null}
                {found.section ? <Detail section={found.section} /> : <p className="lead">{EMPTY[found.span]}</p>}
              </div>
            </Example.Provider>
          ) : (
            <Waiting />
          )}
        </div>
      </main>
    </Shell>
  );
}
