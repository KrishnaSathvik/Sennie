"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Shell } from "@/components/Shell";
import { Widgets } from "@/components/widgets";
import { ACTIVITY_LABELS, type ActivityKind } from "@/lib/activities";
import { api } from "@/lib/client/session";
import type { PatternSection } from "@/lib/types";

/** One activity over all time. */
export function ActivityPage({ kind }: { kind: ActivityKind }) {
  const [section, setSection] = useState<PatternSection | "empty" | "failed" | null>(null);
  useEffect(() => {
    let active = true;
    const zone = encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone);
    api(`activities/${kind}?zone=${zone}`)
      .then(async (response) => {
        if (response.status === 404 || response.status === 401) return "empty" as const;
        if (!response.ok) throw new Error(String(response.status));
        return (await response.json()) as PatternSection;
      })
      .then((found) => active && setSection(found), () => active && setSection("failed"));
    return () => {
      active = false;
    };
  }, [kind]);

  return (
    <Shell>
      <main className="page">
        <div>
          <Link className="link" href="/patterns">
            Back to patterns
          </Link>
          <h1>{ACTIVITY_LABELS[kind]}</h1>
          {section === "empty" ? (
            <p className="lead">Nothing here yet. It fills in as you share more.</p>
          ) : section === "failed" ? (
            <p className="lead">That did not load. Check your connection and open this page again.</p>
          ) : section ? (
            <>
              <p className="lead">{section.summary}</p>
              <Widgets items={section.widgets} />
            </>
          ) : null}
        </div>
      </main>
    </Shell>
  );
}
