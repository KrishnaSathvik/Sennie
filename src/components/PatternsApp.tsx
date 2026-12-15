"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useContext, useEffect, useState } from "react";
import { Example, fromTo, plural, Spark, TimeChart } from "@/components/charts";
import { DownIcon, NextIcon } from "@/components/icons";
import { MiniRing } from "@/components/Ring";
import { Shell } from "@/components/Shell";
import { FAMILY_OF, type Family } from "@/lib/activities";
import { CHANGED, read } from "@/lib/client/session";
import { dateLabel, dayLabel, howLong } from "@/lib/client/when";
import { localMoment } from "@/lib/dates";
import { METRICS } from "@/lib/metrics";
import { duration } from "@/lib/patterns";
import { samplePatterns } from "@/lib/sample";
import type { PatternSection, PatternsView, Period, Totals } from "@/lib/types";

export const PERIODS: Period[] = ["week", "month", "year"];
const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

export function PatternsApp() {
  const router = useRouter();
  const params = useSearchParams();
  const asked = params.get("period");
  const example = params.get("example") !== null;
  const period = PERIODS.find((item) => item === asked) ?? "week";
  const [view, setView] = useState<PatternsView | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    const load = () =>
      readPatterns(period, example).then(
        (found) => {
          if (!active) return;
          setView(found);
          setFailed(false);
        },
        () => active && setFailed(true),
      );
    void load();
    window.addEventListener(CHANGED, load);
    return () => {
      active = false;
      window.removeEventListener(CHANGED, load);
    };
  }, [period, example]);

  const stale = view?.period !== period;
  return (
    <Shell>
      <main className="page">
        <div>
          {example ? <ExampleNote /> : null}
          {view?.sample && !example ? null : <Periods options={PERIODS} chosen={period} onChoose={(item) => router.replace(`/patterns?period=${item}${example ? "&example" : ""}`, { scroll: false })} />}
          {failed ? (
            <>
              <h1>That did not load.</h1>
              <p className="lead">Check your connection and open this page again.</p>
            </>
          ) : view?.sample && !example ? (
            <Nothing />
          ) : view ? (
            <Example.Provider value={view.sample}>
              <div style={{ opacity: stale ? 0.5 : 1 }} aria-busy={stale} key={`${view.period}${view.starts}`}>
                <View view={view} />
              </div>
            </Example.Provider>
          ) : (
            <Waiting title="Patterns" />
          )}
        </div>
      </main>
    </Shell>
  );
}

/** Before the first talk there is nothing to show, and nothing is made up to fill it. */
function Nothing() {
  return (
    <div className="nothing">
      <h1>Nothing here yet.</h1>
      <p className="lead">Once you’ve talked, practiced or made something with Sennie, this page shows what you did, when, and how it changed. Private conversations never count.</p>
      <Link className="btn" href="/talk">
        Start a conversation
      </Link>
      <Link className="link" href="/patterns?example">
        Preview an example
      </Link>
    </div>
  );
}

/** Nobody has an account before their first talk, and then this says the same as the server: nothing of their own yet. */
export const readPatterns = async (period: Period, example: boolean) =>
  (example ? null : await read<PatternsView>(`patterns?${new URLSearchParams({ period, zone: zone() })}`)) ?? samplePatterns(localMoment(zone()).day, period);

export const ExampleNote = () => (
  <div className="example" role="note">
    <p>
      <b>Example</b> Made-up data, not yours.
    </p>
    <Link href="/patterns">Exit example</Link>
  </div>
);

export function Waiting({ title }: { title?: string }) {
  return (
    <div className="waiting-page">
      {title ? <h1 className="sr">{title}</h1> : null}
      <p className="sr" role="status">Loading</p>
      <i /> <i /> <i />
    </div>
  );
}

const NAMES = { week: "Week", month: "Month", year: "Year", all: "All time" };

export function Periods<T extends keyof typeof NAMES>({ options, chosen, onChoose }: { options: T[]; chosen: T; onChoose: (item: T) => void }) {
  return (
    <div className="seg" role="group" aria-label="Period">
      {options.map((item) => (
        <button key={item} type="button" aria-pressed={item === chosen} onClick={() => onChoose(item)}>
          {NAMES[item]}
        </button>
      ))}
    </div>
  );
}

function View({ view }: { view: PatternsView }) {
  const [only, setOnly] = useState<Family | null>(null);
  const { overview, period } = view;
  const titles = new Map(
    view.sections.flatMap((section) => section.widgets.flatMap((widget) => (widget.type === "sessions" ? widget.items.map((item) => [item.turnId, `${item.title}, ${dateLabel(item.at)}`] as const) : []))),
  );
  const sections = view.sections.filter((section) => only === null || FAMILY_OF[section.kind] === only);
  return (
    <>
      <h1>{view.headline}</h1>
      {overview.conversations > 0 ? <Overview overview={overview} period={period} /> : <p className="lead">Talk to Sennie, or show it something, and it turns up here.</p>}
      <TimeChart view={view} today={localMoment(zone()).day} only={only} onOnly={setOnly} />
      {view.reflection ? (
        <section className="back">
          <h2>Looking back</h2>
          <p>{view.reflection.text}</p>
          {view.reflection.turnIds.length > 0 ? (
            <details className="more">
              <summary>
                See what this is based on <DownIcon />
              </summary>
              <ul className="rows">
                {view.reflection.turnIds.map((id, index) => (
                  <li key={id}>
                    <Link href={`/recordings/${id}`}>{titles.get(id) ?? `Moment ${index + 1}`}</Link>
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
        </section>
      ) : null}
      {sections.length > 0 ? (
        <section>
          <h2>Your activities</h2>
          <p className="lead">Open one for its charts, goals and recordings.</p>
          <ul className="cards">
            {sections.map((section) => (
              <li key={`${section.kind}${section.label}`}>
                <Card section={section} period={period} />
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {view.practice && only === null ? <Practice practice={view.practice} /> : null}
      <p className="soft small foot">
        Only your account can open this page. Turn measuring off or delete your data any time in <Link href="/settings">Settings</Link>.
      </p>
    </>
  );
}

/** What Sennie made and what became of it. Opening something is not finishing it, so they are told apart. */
function Practice({ practice: { made, used, finished, items } }: { practice: NonNullable<PatternsView["practice"]> }) {
  const parts = [made > 0 && `Sennie made ${plural(made, "thing")} for you`, used > 0 && `you used ${used}`, finished > 0 && `you finished ${finished}`].filter((part) => part !== false);
  const line = parts.join(", ");
  return (
    <section>
      <h2>Made with Sennie</h2>
      <p className="lead">{line.charAt(0).toUpperCase() + line.slice(1)}.</p>
      <ul className="rows practice">
        {items.map((item, index) => {
          return (
            <li key={index}>
              <span className="first">
                <Link href={`/talk?id=${item.conversationId}`}>{item.title}</Link>
                <small>{[item.kind, item.status].filter(Boolean).join(", ")}</small>
              </span>
              {item.tries > 0 ? (
                <span>
                  {plural(item.tries, "try").replace("trys", "tries")}
                  <small>recorded</small>
                </span>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

const THAN: Record<Period, string> = { week: "the 7 days before", month: "this point last month", year: "this point last year" };

function Overview({ overview, period }: { overview: PatternsView["overview"]; period: Period }) {
  const { before, days, seconds } = overview;
  const tiles: { label: string; value: string; by: keyof Totals; text: (value: number) => string }[] = [
    { label: period === "week" ? `of ${days.length} days with Sennie` : overview.activeDays === 1 ? "day with Sennie" : "days with Sennie", value: String(overview.activeDays), by: "activeDays", text: String },
    ...(seconds > 0 ? [{ label: "recorded", value: duration(seconds), by: "seconds" as const, text: duration }] : []),
    { label: overview.conversations === 1 ? "conversation" : "conversations", value: String(overview.conversations), by: "conversations", text: String },
    { label: overview.recordings === 1 ? "recording" : "recordings", value: String(overview.recordings), by: "recordings", text: String },
  ];
  return (
    <>
      <dl className="stats">
        {tiles.map(({ label, value, by, text }) => {
          const apart = before ? overview[by] - before[by] : 0;
          return (
            <div key={by}>
              <dt>{label}</dt>
              <dd>{value}</dd>
              {before ? <dd className="than">{text(Math.abs(apart)).startsWith("0") ? "the same" : `${text(Math.abs(apart))} ${apart > 0 ? "more" : "fewer"}`.replace(/(s|min|h) fewer$/, "$1 less")}</dd> : null}
            </div>
          );
        })}
      </dl>
      {before ? <p className="soft small">Compared with {THAN[period]}.</p> : null}
    </>
  );
}

/** One activity in short: how often, and the one thing about it worth seeing. */
function Card({ section, period }: { section: PatternSection; period: Period }) {
  const family = FAMILY_OF[section.kind];
  const example = useContext(Example);
  return (
    <Link className="card" href={`/patterns/${section.kind}?${new URLSearchParams({ period, ...(section.label && { called: section.label }), ...(example && { example: "" }) })}`} data-family={family}>
      <span className="head">
        <MiniRing radius={15} seed={section.title.length} />
        <b>{section.title}</b>
        <NextIcon />
      </span>
      <span className="soft">{section.summary}</span>
      <Finding section={section} />
    </Link>
  );
}

function Finding({ section }: { section: PatternSection }) {
  for (const widget of section.widgets) {
    if (widget.type === "trend" && widget.points.length > 0) {
      const values = widget.points.map((point) => point.value);
      return (
        <>
          <Spark values={values} />
          <span>
            <b>{widget.label}</b> {fromTo(values[0], values[values.length - 1], widget.unit)}
            <small>{widget.basis}</small>
          </span>
        </>
      );
    }
    if (widget.type === "compare") {
      const row = widget.comparison.rows.find((item) => METRICS[item.metric]?.aggregate !== "sum" && item.first !== item.latest);
      if (row)
        return (
          <span>
            <b>{row.label}</b> {fromTo(row.first, row.latest, row.unit)}
            <small>{widget.comparison.basis}, first and latest</small>
          </span>
        );
    }
  }
  const topics = section.widgets.find((widget) => widget.type === "topics");
  if (topics && topics.items.length > 0)
    return (
      <span>
        <b>Came up most</b> {topics.items.slice(0, 3).map((item) => item.name).join(", ")}
      </span>
    );
  const latest = section.widgets.find((widget) => widget.type === "sessions")?.items[0];
  return latest ? (
    <span>
      <b>Latest</b> {latest.title}
      <small>
        {dayLabel(latest.at)}
        {latest.seconds > 0 ? `, ${howLong(latest.seconds)}` : ""}
      </small>
    </span>
  ) : null;
}
