"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { DownIcon } from "@/components/icons";
import { MiniRing } from "@/components/Ring";
import { Shell } from "@/components/Shell";
import { Example, Widgets } from "@/components/widgets";
import { CHANGED, read } from "@/lib/client/session";
import { dateLabel, howLong } from "@/lib/client/when";
import { formatDay, localMoment } from "@/lib/dates";
import { samplePatterns } from "@/lib/sample";
import type { PatternsView, Period, Turn } from "@/lib/types";

const PERIODS: Period[] = ["week", "month", "year"];
const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

export function PatternsApp() {
  const router = useRouter();
  const asked = useSearchParams().get("period");
  const period = PERIODS.find((item) => item === asked) ?? "week";
  const [view, setView] = useState<PatternsView | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    const load = () =>
      read<PatternsView>(`patterns?${new URLSearchParams({ period, zone: zone() })}`).then(
        (found) => {
          if (!active) return;
          // Nobody has an account before their first talk, so the example is made here.
          setView(found ?? samplePatterns(localMoment(zone()).day, period));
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
  }, [period]);

  const stale = view?.period !== period;
  return (
    <Shell>
      <main className="page">
        <div>
          <div className="rowtop">
            {view?.sample && !failed ? <p className="example">An example, not you. Yours starts with your first talk.</p> : <p className="soft">Your patterns</p>}
            <div className="seg" role="group" aria-label="Period">
              {PERIODS.map((item) => (
                <button key={item} type="button" aria-pressed={item === period} onClick={() => router.replace(`/patterns?period=${item}`, { scroll: false })}>
                  {item[0].toUpperCase() + item.slice(1)}
                </button>
              ))}
            </div>
          </div>
          {failed ? (
            <>
              <h1>That did not load.</h1>
              <p className="lead">Check your connection and open this page again.</p>
            </>
          ) : view ? (
            <Example.Provider value={view.sample}>
              <div style={{ opacity: stale ? 0.5 : 1 }} aria-busy={stale} key={`${view.period}${view.starts}`}>
                <View view={view} />
              </div>
            </Example.Provider>
          ) : (
            <h1 className="sr">Patterns</h1>
          )}
        </div>
      </main>
    </Shell>
  );
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

function View({ view }: { view: PatternsView }) {
  const { overview } = view;
  const titles = new Map(
    view.sections.flatMap((section) => section.widgets.flatMap((widget) => (widget.type === "sessions" ? widget.items.map((item) => [item.turnId, `${item.title}, ${dateLabel(item.at)}`] as const) : []))),
  );
  return (
    <>
      <h1>{view.headline}</h1>
      <p className="lead">
        {plural(overview.conversations, "talk")}, {plural(overview.recordings, "recording")}
        {overview.seconds > 0 ? `, ${howLong(overview.seconds)} in all` : ""}, on {plural(overview.activeDays, "day")}.
      </p>
      {view.reflection ? (
        <section>
          <h2>Looking back</h2>
          <p className="lead" style={{ color: "inherit" }}>{view.reflection.text}</p>
          {view.reflection.turnIds.length > 0 ? (
            <details className="more">
              <summary>
                From {plural(view.reflection.turnIds.length, "talk")} <DownIcon />
              </summary>
              <p className="soft small acts">
                {view.reflection.turnIds.map((id, index) => (
                  <Link key={id} href={`/recordings/${id}`}>
                    {titles.get(id) ?? `Talk ${index + 1}`}
                  </Link>
                ))}
              </p>
            </details>
          ) : null}
        </section>
      ) : null}
      <Days view={view} />
      {view.sections.map((section) => (
        <section key={section.kind}>
          <div className="rowtop">
            <h2>{section.title}</h2>
            {view.sample ? null : (
              <Link className="link" href={`/patterns/${section.kind}`} aria-label={`${section.title}, all time`}>
                All time
              </Link>
            )}
          </div>
          <p className="lead">{section.summary}</p>
          <Widgets items={section.widgets} />
        </section>
      ))}
      <p className="soft small" style={{ marginTop: 56 }}>
        Only you can see this. Turn it off or delete it any time in <Link href="/settings">Settings</Link>.
      </p>
    </>
  );
}

type Slot = { key: string; short: string; name: string; seconds: number; talks: number };

/** One ring for each day, or each month of a year. Bigger means more time. All sit on one line, because height would look like a mood. */
function Days({ view }: { view: PatternsView }) {
  const { period, overview, sample } = view;
  const slots: Slot[] =
    period === "year"
      ? [...Map.groupBy(overview.days, (day) => day.date.slice(0, 7))].map(([key, days]) => ({
          key,
          short: formatDay(`${key}-01`, { month: "short" }),
          name: formatDay(`${key}-01`, { month: "long", year: "numeric" }),
          seconds: days.reduce((sum, day) => sum + day.seconds, 0),
          talks: days.reduce((sum, day) => sum + day.talks, 0),
        }))
      : overview.days.map((day) => ({
          ...day,
          key: day.date,
          short: formatDay(day.date, period === "week" ? { weekday: "short" } : { day: "numeric" }),
          name: formatDay(day.date, { weekday: "long", month: "long", day: "numeric" }),
        }));
  const [picked, setPicked] = useState<string | null>(null);
  const slot = slots.find((item) => item.key === picked);
  const most = Math.max(1, ...slots.map((item) => item.seconds));
  const largest = period === "month" ? 18 : 34;
  // The area grows with the time, so twice the time looks twice as big.
  const radius = (seconds: number) => Math.max(8, Math.sqrt(seconds / most) * largest);

  return (
    <section>
      <h2>{period === "week" ? "Your week" : period === "month" ? "Your month" : "Your year"}</h2>
      <p className="lead">A bigger ring means more time shared{period === "year" ? " that month" : " that day"}.</p>
      <div className={`days ${period}`}>
        {period === "month" ? [..."SMTWTFS"].map((letter, index) => <span className="head" key={index} aria-hidden="true">{letter}</span>) : null}
        {slots.map((item, index) => (
          <button
            key={item.key}
            type="button"
            style={period === "month" && index === 0 ? { gridColumnStart: new Date(`${item.key}T00:00:00Z`).getUTCDay() + 1 } : undefined}
            disabled={item.talks === 0}
            aria-pressed={item.talks > 0 ? picked === item.key : undefined}
            aria-label={`${item.name}, ${item.talks === 0 ? "nothing shared" : `${plural(item.talks, "talk")}, ${howLong(item.seconds)}`}`}
            onClick={() => setPicked(picked === item.key ? null : item.key)}
          >
            {item.talks > 0 ? <MiniRing radius={radius(item.seconds)} seed={index * 1.7} /> : <i className="none" />}
            <span>{item.short}</span>
          </button>
        ))}
      </div>
      {slot ? <DayCard slot={slot} open={period !== "year" && !sample} /> : null}
    </section>
  );
}

function DayCard({ slot, open }: { slot: Slot; open: boolean }) {
  const [turns, setTurns] = useState<Turn[] | null>(null);
  const [failed, setFailed] = useState(false);
  const wanted = useRef(slot.key);
  useEffect(() => {
    wanted.current = slot.key;
    setTurns(null);
    setFailed(false);
    if (!open) return;
    read<Turn[]>(`turns?day=${slot.key}`).then(
      (list) => wanted.current === slot.key && setTurns(list ?? []),
      () => wanted.current === slot.key && setFailed(true),
    );
  }, [slot.key, open]);
  return (
    <div className="daycard" role="status">
      <h3>{slot.name}</h3>
      <p className="soft small">
        {plural(slot.talks, "talk")}, {howLong(slot.seconds)}
      </p>
      {failed ? <p className="problem small">That day did not load. Pick it again.</p> : null}
      {turns ? (
        <ul className="rows">
          {turns.map((turn) => (
            <li key={turn.id}>
              <Link href={turn.media.length > 0 ? `/recordings/${turn.id}` : `/talk?id=${turn.conversationId}`}>{(turn.activities[0]?.title || turn.request || turn.transcript || "A talk").slice(0, 90)}</Link>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
