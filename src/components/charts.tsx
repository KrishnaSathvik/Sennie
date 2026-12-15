"use client";

import Link from "next/link";
import { createContext, useContext, useEffect, useState } from "react";
import { PlayButton } from "@/components/Clip";
import { BackIcon, DownIcon, NextIcon } from "@/components/icons";
import { FAMILIES, FAMILY_OF, type Family } from "@/lib/activities";
import { read } from "@/lib/client/session";
import { dateLabel, howLong, timeLabel } from "@/lib/client/when";
import { formatDay } from "@/lib/dates";
import { formatMetric, METRICS } from "@/lib/metrics";
import { duration } from "@/lib/patterns";
import type { Comparison, PatternsView, Turn, Widget } from "@/lib/types";

/** True on the example page, where nothing behind a chart exists, so nothing plays or saves. */
export const Example = createContext(false);

export const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

// Numbers --------------------------------------------------------------------

const UNIT_WORDS: Record<string, string> = { BPM: "beats a minute", wpm: "words a minute", cents: "cents", dB: "decibels", ms: "milliseconds", Hz: "a second" };

/** A value with its unit. How it reads depends only on the unit, so any metric with that unit will do. */
function withUnit(value: number, unit: string): string {
  const metric = Object.values(METRICS).find((item) => item.unit === unit);
  return metric ? formatMetric(metric.id, value) : `${Math.round(value * 10) / 10} ${unit}`.trim();
}

/** Only the number, for where the unit stands beside it. */
const bare = (value: number, unit: string) => (UNIT_WORDS[unit] ? (unit === "Hz" ? value.toFixed(1) : String(Math.round(value))) : withUnit(value, unit));

/** "16 more". Never better or worse, because we can't know that. */
function change(from: number, to: number, unit: string): string | null {
  if (bare(from, unit) === bare(to, unit)) return null;
  const apart = Math.abs(to - from);
  const up = to > from;
  if (unit === "note") return `${plural(Math.round(apart), "key")} ${up ? "higher" : "lower"}`;
  if (unit === "%") return `${Math.round(apart) || 1} points ${up ? "more" : "less"}`;
  return `${bare(apart, unit)} ${up ? "more" : "less"}`;
}

// Time by day ----------------------------------------------------------------

type Part = { family: Family; seconds: number };
type Slot = { key: string; short: string; name: string; seconds: number; talks: number; parts: Part[]; ahead: boolean };

const ORDER = Object.keys(FAMILIES) as Family[];

const byFamily = (parts: PatternsView["overview"]["days"][number]["parts"]): Part[] =>
  ORDER.map((family) => ({ family, seconds: parts.reduce((sum, part) => sum + (FAMILY_OF[part.kind] === family ? part.seconds : 0), 0) })).filter((part) => part.seconds > 0);

function slotsOf({ period, overview }: PatternsView, today: string): Slot[] {
  if (period !== "year")
    return overview.days.map((day) => ({
      key: day.date,
      short: formatDay(day.date, period === "week" ? { weekday: "short" } : { day: "numeric" }),
      name: day.date === today ? "Today" : formatDay(day.date, { weekday: "long", month: "long", day: "numeric" }),
      seconds: day.seconds,
      talks: day.talks,
      parts: byFamily(day.parts),
      ahead: day.date > today,
    }));
  return [...Map.groupBy(overview.days, (day) => day.date.slice(0, 7))].map(([key, days]) => ({
    key,
    short: formatDay(`${key}-01`, { month: "short" }),
    name: formatDay(`${key}-01`, { month: "long", year: "numeric" }),
    seconds: days.reduce((sum, day) => sum + day.seconds, 0),
    talks: days.reduce((sum, day) => sum + day.talks, 0),
    parts: byFamily(days.flatMap((day) => day.parts)),
    ahead: key > today.slice(0, 7),
  }));
}

/** Round times, so the lines read as 1, 5 or 30 minutes. */
const STEPS = [5, 10, 20, 30, 60, 120, 180, 300, 360, 480, 600, 900, 1200, 1800, 3600, 7200, 10_800, 18_000, 36_000, 72_000, 180_000, 360_000];

/** One bar for each day, or each month of a year, split by what it was spent on. Choosing a bar shows that day. */
export function TimeChart({ view, today, only, onOnly }: { view: PatternsView; today: string; only: Family | null; onOnly: (family: Family | null) => void }) {
  const example = useContext(Example);
  const { period } = view;
  const slots = slotsOf(view, today);
  const active = slots.filter((slot) => slot.talks > 0);
  const [picked, setPicked] = useState(active.at(-1)?.key ?? "");
  const families = ORDER.filter((family) => slots.some((slot) => slot.parts.some((part) => part.family === family)));
  const most = Math.max(...slots.map((slot) => slot.seconds));
  const timed = most > 0;
  const step = STEPS.find((size) => size * 2 >= most) ?? Math.ceil(most / 2);
  const slot = active.find((item) => item.key === picked);
  const at = slot ? active.indexOf(slot) : -1;
  const unrecorded = timed && active.some((item) => item.seconds === 0);
  const mostTalks = Math.max(1, ...slots.map((item) => item.talks));
  if (active.length === 0) return null;

  return (
    <section>
      <h2>{timed ? `Time you shared, ${period === "year" ? "month by month" : "day by day"}` : "Conversations, day by day"}</h2>
      <p className="lead">{timed ? "How long your recordings were." : "How many conversations you had."} Pick a bar to see what was in it.</p>
      {families.length > 1 ? (
        <div className="legend" role="group" aria-label="Show one kind">
          <button type="button" aria-pressed={only === null} onClick={() => onOnly(null)}>
            All
          </button>
          {families.map((family) => (
            <button key={family} type="button" data-family={family} aria-pressed={only === family} onClick={() => onOnly(only === family ? null : family)}>
              <i /> {FAMILIES[family]}
            </button>
          ))}
        </div>
      ) : null}
      <div className="overtime">
        <div className={`days ${period}`} data-family={only ?? undefined}>
          <div className="lines" aria-hidden="true">
            {timed ? [2, 1, 0].map((line) => <span key={line}><b>{line === 0 ? "0" : duration(line * step)}</b></span>) : null}
          </div>
          <div className="cols" role="group" aria-label={timed ? "Time each day" : "Talks each day"}>
            {slots.map((item, index) => {
              const total = timed ? (item.seconds / (2 * step)) * 100 : (item.talks / mostTalks) * 90;
              return (
                <button
                  key={item.key}
                  type="button"
                  disabled={item.talks === 0}
                  data-ahead={item.ahead}
                  aria-pressed={item.talks > 0 ? item.key === picked : undefined}
                  aria-label={`${item.name}, ${item.talks === 0 ? "nothing shared" : `${plural(item.talks, "conversation")}${item.seconds > 0 ? `, ${howLong(item.seconds)}` : ""}`}`}
                  onClick={() => setPicked(item.key)}
                >
                  <span className="room">
                    {item.talks === 0 ? null : timed && item.seconds === 0 ? (
                      <i className="typed" />
                    ) : (
                      <span className="stack" style={{ height: `${total}%` }}>
                        {timed ? item.parts.map((part) => <i key={part.family} data-family={part.family} data-off={only !== null && only !== part.family} style={{ flexGrow: part.seconds }} />) : <i style={{ flexGrow: 1 }} />}
                      </span>
                    )}
                  </span>
                  <span className="tick">{period !== "month" ? <>{item.short[0]}<span className="rest">{item.short.slice(1)}</span></> : index % 7 === 0 ? item.short : ""}</span>
                </button>
              );
            })}
          </div>
          {unrecorded ? (
            <p className="key">
              <i /> Typed or a photo, so no recording
            </p>
          ) : null}
        </div>
        {slot ? (
          <div className="daycard">
            <div className="rowtop">
              <h3 role="status">{slot.name}</h3>
              <div className="steps">
                <button type="button" aria-label="Earlier" disabled={at <= 0} onClick={() => setPicked(active[at - 1].key)}>
                  <BackIcon />
                </button>
                <button type="button" aria-label="Later" disabled={at >= active.length - 1} onClick={() => setPicked(active[at + 1].key)}>
                  <NextIcon />
                </button>
              </div>
            </div>
            <p className="soft small">
              {plural(slot.talks, "conversation")}
              {slot.seconds > 0 ? `, ${howLong(slot.seconds)} recorded` : ""}
            </p>
            {period === "year" ? <Split slot={slot} /> : <DayList view={view} day={slot.key} example={example} />}
          </div>
        ) : null}
      </div>
    </section>
  );
}

const Split = ({ slot }: { slot: Slot }) => (
  <ul className="rows">
    {slot.parts.map((part) => (
      <li key={part.family}>
        <span className="named" data-family={part.family}>
          <i /> {FAMILIES[part.family]}
        </span>
        <span>{howLong(part.seconds)}</span>
      </li>
    ))}
  </ul>
);

type Entry = { id: string; title: string; note: string; family: Family; href: string | null };

function DayList({ view, day, example }: { view: PatternsView; day: string; example: boolean }) {
  const [turns, setTurns] = useState<Turn[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (example) return;
    let active = true;
    setFailed(false);
    read<Turn[]>(`turns?day=${day}`).then((list) => active && setTurns(list ?? []), () => active && setFailed(true));
    return () => {
      active = false;
    };
  }, [day, example]);

  if (failed) return <p className="problem small" role="alert">That day did not load. Pick it again.</p>;
  if (!example && !turns) return <p className="waiting" aria-hidden="true" />;
  const entries: Entry[] = example
    ? view.sections.flatMap((section) =>
        section.widgets.flatMap((widget) =>
          widget.type === "sessions"
            ? widget.items
                .filter((item) => item.at.startsWith(day))
                .map((item) => ({ id: item.turnId, title: item.title, note: item.seconds > 0 ? howLong(item.seconds) : "Photo", family: FAMILY_OF[section.kind], href: null }))
            : [],
        ),
      )
    : turns!.map((turn) => {
        const activity = turn.activities.find((item) => !item.excluded) ?? turn.activities[0];
        const seconds = turn.media.reduce((sum, item) => sum + item.seconds, 0);
        const what = seconds > 0 ? howLong(seconds) : turn.media.length > 0 ? "Photo" : "Typed";
        return {
          id: turn.id,
          title: (activity?.title || turn.request || turn.transcript || "A conversation").slice(0, 90),
          note: `${timeLabel(turn.createdAt)}, ${what.toLowerCase()}`,
          family: FAMILY_OF[activity?.kind ?? "other"],
          href: turn.media.length > 0 ? `/recordings/${turn.id}` : `/talk?id=${turn.conversationId}`,
        };
      });
  return (
    <ul className="rows">
      {entries.map((entry) => (
        <li key={entry.id}>
          <span className="first named" data-family={entry.family}>
            <i />
            <span>
              {entry.href ? <Link href={entry.href}>{entry.title}</Link> : entry.title}
              <small>{entry.note}</small>
            </span>
          </span>
        </li>
      ))}
    </ul>
  );
}

// Change over time -----------------------------------------------------------

type TrendData = Extract<Widget, { type: "trend" }>;

/** Three round numbers that hold every value. */
function scale(values: number[]): [number, number, number] {
  const least = Math.min(...values);
  const most = Math.max(...values);
  const rough = Math.max(most - least, Math.abs(most) * 0.05, 0.2) / 2;
  const power = 10 ** Math.floor(Math.log10(rough));
  for (const step of [1, 2, 2.5, 5, 10, 20, 25, 50].map((size) => size * power)) {
    const low = Math.floor(least / step) * step;
    if (low + 2 * step >= most) return [low, low + step, low + 2 * step];
  }
  return [least, (least + most) / 2, most];
}

/** The line alone, small, for a card that says the numbers beside it. */
export function Spark({ values }: { values: number[] }) {
  const least = Math.min(...values);
  const apart = Math.max(...values) - least || 1;
  const points = values.map((value, index) => ({ x: (index / Math.max(1, values.length - 1)) * 100, y: 88 - ((value - least) / apart) * 76 }));
  const end = points[points.length - 1];
  return (
    <div className="spark" aria-hidden="true">
      <svg viewBox="0 0 100 100" preserveAspectRatio="none">
        <path d={points.map((point, index) => `${index ? "L" : "M"}${point.x} ${point.y}`).join("")} />
      </svg>
      <i style={{ left: `${end.x}%`, top: `${end.y}%` }} />
    </div>
  );
}

/** "88 to 104 beats a minute" */
export const fromTo = (first: number, latest: number, unit: string) =>
  change(first, latest, unit) ? `${bare(first, unit)} to ${withWords(latest, unit)}` : `Still ${withWords(latest, unit)}`;
const withWords = (value: number, unit: string) => `${bare(value, unit)}${UNIT_WORDS[unit] ? ` ${UNIT_WORDS[unit]}` : ""}`;

/** Everything measured about one piece, one number at a time. Point at the line, slide along it or use the arrow keys. */
export function Trends({ basis, trends }: { basis: string; trends: TrendData[] }) {
  const example = useContext(Example);
  const [chosen, setChosen] = useState(0);
  const trend = trends[Math.min(chosen, trends.length - 1)];
  const { unit, points } = trend;
  const [index, setIndex] = useState(points.length - 1);
  const at = Math.min(index, points.length - 1);
  const point = points[at];
  const [low, middle, high] = scale(points.map((item) => item.value));
  const place = points.map((item, order) => ({ x: points.length === 1 ? 50 : (order / (points.length - 1)) * 100, y: 100 - ((item.value - low) / (high - low)) * 100 }));
  const guesses = points.filter((item) => item.quality !== "valid").length;
  const moved = change(points[0].value, point.value, unit);
  const words = (item: (typeof points)[number]) => `${dateLabel(item.at)}: ${withWords(item.value, unit)}${item.quality === "valid" ? "" : ", estimated"}`;

  return (
    <section>
      <h2>{basis}, over time</h2>
      {trends.length > 1 ? (
        <div className="tabs" role="group" aria-label="What to show">
          {trends.map((item, order) => (
            <button key={item.label} type="button" aria-pressed={item === trend} onClick={() => setChosen(order)}>
              {item.label}
            </button>
          ))}
        </div>
      ) : (
        <h3>{trend.label}</h3>
      )}
      <p className="soft">{trend.about}.</p>
      <div className="readout">
        <p>
          <b>{bare(point.value, unit)}</b> {UNIT_WORDS[unit]}
        </p>
        <p className="soft">
          {dateLabel(point.at)}
          {at === 0 ? ", the first one" : moved ? `, ${moved} than the first` : ", same as the first"}
        </p>
      </div>
      <div className="chart">
        <div className="y" aria-hidden="true">
          {[high, middle, low].map((value) => (
            <span key={value}>{bare(value, unit)}</span>
          ))}
        </div>
        <div
          className="plot"
          onPointerMove={(event) => {
            const box = event.currentTarget.getBoundingClientRect();
            setIndex(Math.max(0, Math.min(points.length - 1, Math.round(((event.clientX - box.left) / box.width) * (points.length - 1)))));
          }}
        >
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
            <path d={place.map(({ x, y }, order) => `${order ? "L" : "M"}${x} ${y}`).join("")} />
          </svg>
          <i className="hair" style={{ left: `${place[at].x}%` }} />
          {place.map(({ x, y }, order) => (
            <i key={order} className="dot" data-sure={guesses === points.length || points[order].quality === "valid"} data-on={order === at} style={{ left: `${x}%`, top: `${y}%` }} />
          ))}
          <input type="range" min={0} max={points.length - 1} value={at} aria-label={`${trend.label}, ${basis}`} aria-valuetext={words(point)} onChange={(event) => setIndex(Number(event.target.value))} />
        </div>
        <div className="x" aria-hidden="true">
          <span>{dateLabel(points[0].at)}</span>
          {points.length > 1 ? <span>{dateLabel(points[points.length - 1].at)}</span> : null}
        </div>
      </div>
      {example ? null : (
        <div className="hear">
          {point.mediaId ? <PlayButton media={{ id: point.mediaId }} name={`the recording from ${dateLabel(point.at)}`} /> : null}
          <Link className="link" href={`/recordings/${point.turnId}`}>
            Open the one from {dateLabel(point.at)}
          </Link>
        </div>
      )}
      <p className="soft small">
        {guesses === 0 ? "" : guesses === points.length ? "Worked out from the sound, so these are estimates. " : "Open dots are estimates. "}
        Each dot is one recording.
      </p>
      <details className="more">
        <summary>
          Show as a list <DownIcon />
        </summary>
        <ul className="rows">
          {points.map((item, order) => (
            <li key={order}>
              <span>{dateLabel(item.at)}</span>
              <span>
                {withWords(item.value, unit)}
                {item.quality === "valid" ? "" : ", estimated"}
              </span>
            </li>
          ))}
        </ul>
      </details>
    </section>
  );
}

// Two recordings -------------------------------------------------------------

/** What differs between two recordings, with both there to hear. What did not change is only named. */
export function Compare({ comparison }: { comparison: Comparison }) {
  const example = useContext(Example);
  const { first, latest, rows } = comparison;
  const moved = rows.filter((row) => change(row.first, row.latest, row.unit));
  const same = rows.filter((row) => !moved.includes(row));
  return (
    <>
      {example ? null : (
        <div className="pair">
          {[first, latest].map((side, index) => (
            <div key={side.turnId}>
              {side.mediaId ? <PlayButton media={{ id: side.mediaId }} name={`the one from ${dateLabel(side.at)}`} /> : null}
              <span>
                {index === 0 ? "Earlier" : "Later"}
                <small>
                  <Link href={`/recordings/${side.turnId}`}>{dateLabel(side.at)}</Link>
                </small>
              </span>
            </div>
          ))}
        </div>
      )}
      {moved.length > 0 ? (
        <table>
          <thead>
            <tr>
              <th scope="col">
                <span className="sr">Measured</span>
              </th>
              <th scope="col">{dateLabel(first.at)}</th>
              <th scope="col">{dateLabel(latest.at)}</th>
              <th scope="col">Change</th>
            </tr>
          </thead>
          <tbody>
            {moved.map((row) => (
              <tr key={row.metric}>
                <th scope="row">
                  {row.label}
                  {UNIT_WORDS[row.unit] ? <small>{UNIT_WORDS[row.unit]}</small> : null}
                </th>
                <td>{bare(row.first, row.unit)}</td>
                <td>{bare(row.latest, row.unit)}</td>
                <td className="soft">{change(row.first, row.latest, row.unit)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      {same.length > 0 ? <p className="soft small same">No change in {new Intl.ListFormat("en").format(same.map((row) => row.label.toLowerCase()))}.</p> : null}
    </>
  );
}
