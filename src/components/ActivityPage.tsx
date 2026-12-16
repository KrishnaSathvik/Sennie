"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { ActivityBadge } from "@/components/Badge";
import { between, Example } from "@/components/charts";
import { BackIcon } from "@/components/icons";
import { ExampleNote, Periods, PERIODS, readPatterns, Waiting } from "@/components/PatternsApp";
import { Shell } from "@/components/Shell";
import { Detail } from "@/components/widgets";
import { FAMILY_OF, nameOf, type ActivityKind } from "@/lib/activities";
import { api } from "@/lib/client/session";
import { localMoment } from "@/lib/dates";
import { periodDays } from "@/lib/patterns";
import type { PatternSection, Period } from "@/lib/types";

const EMPTY: Record<Period, string> = { week: "Nothing in the last 7 days.", month: "Nothing in the last 30 days.", all: "Nothing here yet." };

type Found = { span: Period; section: PatternSection | null; sample: boolean };

async function load(kind: ActivityKind, called: string | null, span: Period, example: boolean): Promise<Found> {
  if (example) {
    const view = await readPatterns(span, true);
    return { span, section: view.sections.find((item) => item.kind === kind) ?? null, sample: true };
  }
  const query = new URLSearchParams({ zone: Intl.DateTimeFormat().resolvedOptions().timeZone, period: span, ...(called && { called }) });
  const response = await api(`activities/${kind}?${query}`);
  if (response.ok) return { span, section: await response.json(), sample: false };
  if (response.status !== 404 && response.status !== 401) throw new Error(String(response.status));
  return { span, section: null, sample: false };
}

/** One activity, in a period or over all time. */
export function ActivityPage({ kind }: { kind: ActivityKind }) {
  const router = useRouter();
  const params = useSearchParams();
  const asked = params.get("period");
  const called = kind === "other" ? params.get("called") : null;
  const example = params.get("example") !== null;
  const span = PERIODS.find((item) => item === asked) ?? "all";
  const [found, setFound] = useState<Found | "failed" | null>(null);
  useEffect(() => {
    let active = true;
    load(kind, called, span, example).then((next) => active && setFound(next), () => active && setFound("failed"));
    return () => {
      active = false;
    };
  }, [kind, called, span, example]);

  const stale = found !== null && found !== "failed" && found.span !== span;
  const { starts, ends } = periodDays(localMoment(Intl.DateTimeFormat().resolvedOptions().timeZone).day, span);
  return (
    <Shell>
      {example ? <ExampleNote /> : null}
      <main className="page patterns" data-family={FAMILY_OF[kind]}>
        <div>
          <Link className="link back-link" href={`/patterns?${new URLSearchParams({ period: span, ...(example && { example: "" }) })}`}>
            <BackIcon /> Patterns
          </Link>
          <header className="heading">
            <div className="who">
              <ActivityBadge kind={kind} />
              <div>
                <h1>{(found && found !== "failed" && found.section?.title) || nameOf({ kind, label: called })}</h1>
                {span === "all" ? null : <p className="soft">{between(starts, ends)}</p>}
              </div>
            </div>
            <Periods options={PERIODS} chosen={span} onChoose={(item) => router.replace(`/patterns/${kind}?${new URLSearchParams({ period: item, ...(called && { called }), ...(example && { example: "" }) })}`, { scroll: false })} />
          </header>
          {found === "failed" ? (
            <p className="lead">That did not load. Check your connection and open this page again.</p>
          ) : found ? (
            <Example.Provider value={found.sample}>
              <div style={{ opacity: stale ? 0.5 : 1 }} aria-busy={stale} key={found.span}>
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
