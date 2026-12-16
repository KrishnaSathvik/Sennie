"use client";

import Link from "next/link";
import { createContext, useContext, useEffect, useRef, useState } from "react";
import { PlayButton } from "@/components/Clip";
import { BackIcon, DownIcon, NextIcon } from "@/components/icons";
import { Units } from "@/components/Units";
import { FAMILY_OF, type ActivityKind } from "@/lib/activities";
import { dateLabel, howLong } from "@/lib/client/when";
import { addDays, formatDay } from "@/lib/dates";
import { formatMetric, METRICS } from "@/lib/metrics";
import { duration } from "@/lib/patterns";
import type { Comparison, Counts, PatternsView, Period, Slot, Widget } from "@/lib/types";

/** True on the example page, where nothing behind a chart exists, so nothing plays or saves. */
export const Example = createContext(false);

export const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

// Numbers --------------------------------------------------------------------

export const UNIT_WORDS: Record<string, string> = { BPM: "beats a minute", wpm: "words a minute", cents: "cents", dB: "decibels", ms: "milliseconds", Hz: "a second" };

/** A value with its unit. How it reads depends only on the unit, so any metric with that unit will do. */
function withUnit(value: number, unit: string): string {
  const metric = Object.values(METRICS).find((item) => item.unit === unit);
  return metric ? formatMetric(metric.id, value) : `${Math.round(value * 10) / 10} ${unit}`.trim();
}

/** Only the number, for where the unit stands beside it. */
export const bare = (value: number, unit: string) => (UNIT_WORDS[unit] ? (unit === "Hz" ? value.toFixed(1) : String(Math.round(value))) : withUnit(value, unit));

/** "16 more". Never better or worse, because we can't know that. */
export function change(from: number, to: number, unit: string): string | null {
  if (bare(from, unit) === bare(to, unit)) return null;
  const apart = Math.abs(to - from);
  const up = to > from;
  if (unit === "note") return `${plural(Math.round(apart), "key")} ${up ? "higher" : "lower"}`;
  if (unit === "%") return `${Math.round(apart) || 1} points ${up ? "more" : "less"}`;
  return `${bare(apart, unit)} ${up ? "more" : "less"}`;
}

// Over time ------------------------------------------------------------------

type Metric = { key: string; name: string; of: (counts: Counts) => number; timed: boolean; /** "4 minutes", "2 conversations" */ words: (value: number) => string };

/** In this order. Live calls and recordings have their own time, and are never drawn as one. */
const METRIC: Metric[] = [
  { key: "live", name: "Live calls", of: (counts) => counts.liveSeconds, timed: true, words: howLong },
  { key: "audio", name: "Recorded audio", of: (counts) => counts.audioSeconds, timed: true, words: howLong },
  { key: "video", name: "Video", of: (counts) => counts.videoSeconds, timed: true, words: howLong },
  { key: "practice", name: "Practice sessions", of: (counts) => counts.practice, timed: false, words: (value) => plural(value, "session") },
  { key: "conversations", name: "Conversations", of: (counts) => counts.conversations, timed: false, words: (value) => plural(value, "conversation") },
  { key: "made", name: "Things made", of: (counts) => counts.made, timed: false, words: (value) => plural(value, "thing") },
];

/** Round steps, so the lines read as 5 or 30 minutes, or as whole numbers. */
const SECONDS = [5, 10, 20, 30, 60, 120, 180, 300, 360, 480, 600, 900, 1200, 1800, 3600, 7200, 10_800, 18_000, 36_000, 72_000, 180_000, 360_000];
const WHOLE = [1, 2, 3, 5, 10, 20, 25, 50, 100, 200, 500, 1000];

const shortDay = (day: string) => formatDay(day, { month: "short", day: "numeric" });
export const between = (starts: string, ends: string) =>
  starts === ends ? shortDay(ends) : `${shortDay(starts)} – ${starts.slice(0, 7) === ends.slice(0, 7) ? formatDay(ends, { day: "numeric" }) : shortDay(ends)}`;

function nameOf({ starts, ends }: Slot, unit: PatternsView["chart"]["unit"], today: string): string {
  if (unit === "month") return formatDay(starts, { month: "long", year: "numeric" });
  if (unit === "week") return between(starts, ends);
  return starts === today ? "Today" : formatDay(starts, { weekday: "long", month: "long", day: "numeric" });
}

/** One row that slides sideways where it is narrow. The chosen one is brought into sight without moving the page. */
function Tabs({ items, chosen, onChoose }: { items: { key: string; name: string }[]; chosen: string; onChoose: (key: string) => void }) {
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const on = row.current?.querySelector<HTMLElement>("[aria-pressed=true]");
    if (!row.current || !on) return;
    const [box, its] = [row.current.getBoundingClientRect(), on.getBoundingClientRect()];
    if (its.left < box.left || its.right > box.right) row.current.scrollLeft += its.left - box.left - (box.width - its.width) / 2;
  }, [chosen]);
  return (
    <div className="tabs" role="group" aria-label="What to show" ref={row}>
      {items.map((item) => (
        <button key={item.key} type="button" aria-pressed={item.key === chosen} onClick={() => onChoose(item.key)}>
          {item.name}
        </button>
      ))}
    </div>
  );
}

/** When they did what: a bar for each day, 7 days or month, or a calendar. With only one to draw there is nothing to compare, and the rest of the page says what was in it. */
export function OverTime({ view, today }: { view: PatternsView; today: string }) {
  const { unit, slots } = view.chart;
  const active = slots.filter((slot) => slot.counts.conversations > 0 || slot.counts.made > 0);
  const shown = METRIC.filter((metric) => slots.filter((slot) => metric.of(slot.counts) > 0).length > 1);
  // What they do on the most days comes first. Conversations are in everything, so they lead only when nothing else can.
  const often = (metric: Metric) => (metric.key === "conversations" ? 0 : slots.filter((slot) => metric.of(slot.counts) > 0).length);
  const [chosen, setChosen] = useState([...shown].sort((a, b) => often(b) - often(a))[0]?.key);
  const [picked, setPicked] = useState(active.at(-1)?.starts ?? "");
  const [byDay, setByDay] = useState(false);
  const metric = shown.find((item) => item.key === chosen) ?? shown[0];
  const at = Math.max(0, active.findIndex((slot) => slot.starts === picked));
  const slot = active[at];
  if (!metric) return null;

  const most = Math.max(...slots.map((item) => metric.of(item.counts)));
  const steps = metric.timed ? SECONDS : WHOLE;
  const step = steps.find((size) => size * 2 >= most) ?? Math.ceil(most / 2);
  const every = slots.length > 14 ? 7 : 1;
  return (
    <section className="panel">
      <div className="title">
        <h2>Activity over time</h2>
        {view.calendar ? (
          <div className="seg" role="group" aria-label="How to show it">
            <button type="button" aria-pressed={!byDay} onClick={() => setByDay(false)}>{unit === "month" ? "Months" : "Weeks"}</button>
            <button type="button" aria-pressed={byDay} onClick={() => setByDay(true)}>Days</button>
          </div>
        ) : (
          <p className="soft small">Pick a bar to see what you did.</p>
        )}
      </div>
      {byDay && view.calendar ? <Calendar days={view.calendar} view={view} today={today} /> : null}
      {byDay ? null : shown.length > 1 ? (
        <Tabs items={shown.map((item) => ({ key: item.key, name: item.name }))} chosen={metric.key} onChoose={setChosen} />
      ) : null}
      {byDay ? null : <div className="overtime">
        <div className="days" data-unit={unit} data-many={every > 1}>
          <div className="lines" aria-hidden="true">
            {[2, 1, 0].map((line) => (
              <span key={line}>
                <b>{line === 0 ? "0" : metric.timed ? duration(line * step) : line * step}</b>
              </span>
            ))}
          </div>
          <div className="cols" role="group" aria-label={`${metric.name}, each ${unit === "week" ? "7 days" : unit}`}>
            {slots.map((item, index) => {
              const value = metric.of(item.counts);
              const has = active.includes(item);
              const short = unit === "month" ? formatDay(item.starts, { month: "short" }) : unit === "week" || every > 1 ? shortDay(item.starts) : formatDay(item.starts, { weekday: "short" });
              // Counted from the end, because the last one is today.
              const named = unit === "day" ? (slots.length - 1 - index) % every === 0 : slots.length <= 8 || (slots.length - 1 - index) % Math.ceil(slots.length / 6) === 0;
              return (
                <button key={item.starts} type="button" disabled={!has} aria-pressed={has ? item === slot : undefined} aria-label={`${nameOf(item, unit, today)}, ${value > 0 ? metric.words(value) : "none"}`} onClick={() => setPicked(item.starts)}>
                  <span className="room">{value > 0 ? <span className="stack" style={{ height: `${(value / (2 * step)) * 100}%` }} /> : has ? <i className="none" /> : null}</span>
                  <span className="tick">{named ? short : ""}</span>
                </button>
              );
            })}
          </div>
          {active.some((item) => metric.of(item.counts) === 0) ? (
            <p className="key">
              <i /> You did something else {unit === "day" ? "that day" : "then"}
            </p>
          ) : null}
        </div>
        <div className="daycard">
          <div className="rowtop">
            <h3 role="status">{nameOf(slot, unit, today)}</h3>
            <div className="steps">
              <button type="button" aria-label="Earlier" disabled={at <= 0} onClick={() => setPicked(active[at - 1].starts)}>
                <BackIcon />
              </button>
              <button type="button" aria-label="Later" disabled={at >= active.length - 1} onClick={() => setPicked(active[at + 1].starts)}>
                <NextIcon />
              </button>
            </div>
          </div>
          <Did slot={slot} view={view} />
        </div>
      </div>}
    </section>
  );
}

/** Where one activity has its own page. */
export const activityHref = ({ kind, label }: { kind: ActivityKind; label: string | null }, period: Period, example: boolean) =>
  `/patterns/${kind}?${new URLSearchParams({ period, ...(label && { called: label }), ...(example && { example: "" }) })}`;

type Way = { key: "live" | "text" | "audio" | "video" | "photo"; name: string; count: number; seconds: number };
/** The ways they used Sennie. One conversation can have all of them, so they are never added up. */
export function waysOf(counts: Counts): Way[] {
  const ways: Way[] = [
    { key: "live", name: counts.calls === 1 ? "Live call" : "Live calls", count: counts.calls, seconds: counts.liveSeconds },
    { key: "text", name: counts.texts === 1 ? "Text message" : "Text messages", count: counts.texts, seconds: 0 },
    { key: "audio", name: counts.audios === 1 ? "Audio recording" : "Audio recordings", count: counts.audios, seconds: counts.audioSeconds },
    { key: "video", name: counts.videos === 1 ? "Video" : "Videos", count: counts.videos, seconds: counts.videoSeconds },
    { key: "photo", name: counts.photos === 1 ? "Photo" : "Photos", count: counts.photos, seconds: 0 },
  ];
  return ways.filter((way) => way.count > 0);
}

/** What was done in one day, 7 days or month. Not a list of conversations: those are in the side list. */
function Did({ slot: { counts, did }, view }: { slot: Slot; view: PatternsView }) {
  const example = useContext(Example);
  return (
    <>
      <dl className="sums">
        {[
          { name: plural(counts.conversations, "conversation"), seconds: 0, has: counts.conversations },
          ...waysOf(counts).map((way) => ({ name: `${way.count} ${way.name.toLowerCase()}`, seconds: way.seconds, has: 1 })),
          { name: `${plural(counts.made, "thing")} made`, seconds: 0, has: counts.made },
        ].filter((line) => line.has > 0).map((line) => (
          <div key={line.name}>
            <dt>{line.name}</dt>
            {line.seconds > 0 ? <dd>{duration(line.seconds)}</dd> : null}
          </div>
        ))}
      </dl>
      {did.length > 0 ? (
        <ul className="rows">
          {did.map((item) => (
            <li key={`${item.kind}${item.label}`}>
              <span className="named first" data-family={FAMILY_OF[item.kind]}>
                <i /> {view.sections.some((section) => section.kind === item.kind && section.label === item.label) ? <Link href={activityHref(item, view.period, example)}>{item.title}</Link> : item.title}
              </span>
              {item.sessions > 1 ? <span>{item.sessions} times</span> : null}
            </li>
          ))}
        </ul>
      ) : null}
    </>
  );
}

/** The last 12 weeks, a square for each day. How dark it is says how many conversations there were. */
function Calendar({ days, view, today }: { days: Slot[]; view: PatternsView; today: string }) {
  const [picked, setPicked] = useState(days[days.length - 1].starts);
  const on = new Map(days.map((day) => [day.starts, day]));
  // Whole weeks from Sunday, so that a row is always the same day of the week.
  const weekday = new Date(`${today}T00:00:00Z`).getUTCDay();
  const start = addDays(today, -weekday - 77);
  const all = Array.from({ length: 78 + weekday }, (_, index) => addDays(start, index));
  const slot = on.get(picked)!;
  return (
    <>
      <p className="soft small">The last 12 weeks. The stronger the color, the more conversations.</p>
      <div className="overtime">
        <div className="calendar">
          <div className="weeks" role="group" aria-label="Days">
            {all.map((date, index) => {
              const day = on.get(date);
              const turns = (at: number) => date.slice(5, 7) !== all[index + at].slice(5, 7);
              // The first month is left out when the next one starts beside it, or their names would touch.
              const month = index % 7 === 0 && (index === 0 ? !turns(7) && !turns(14) : turns(-7)) ? formatDay(date, { month: "short" }) : null;
              const talks = day?.counts.conversations ?? 0;
              return (
                <span key={date}>
                  {month && index < all.length - 7 ? <b aria-hidden="true">{month}</b> : null}
                  {day ? (
                    <button type="button" data-much={Math.min(3, Math.max(1, talks))} aria-pressed={date === picked} aria-label={`${nameOf(day, "day", today)}, ${plural(talks, "conversation")}`} onClick={() => setPicked(date)} />
                  ) : (
                    <i />
                  )}
                </span>
              );
            })}
          </div>
        </div>
        <div className="daycard">
          <h3 role="status">{nameOf(slot, "day", today)}</h3>
          <Did slot={slot} view={view} />
        </div>
      </div>
    </>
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

type Point = { at: string; value: number };

/** A small line from the first number to the last day. The card says the latest number above it, so it is not said again. */
export function MiniTrend({ points: given, unit }: { points: Point[]; unit: string }) {
  const values = given.map((point) => point.value);
  const least = Math.min(...values);
  const apart = Math.max(...values) - least;
  const points = values.map((value, index) => ({ x: (index / (values.length - 1)) * 100, y: apart ? 92 - ((value - least) / apart) * 84 : 50 }));
  return (
    <span className="mini">
      <span className="spark" aria-hidden="true">
        <svg viewBox="0 0 100 100" preserveAspectRatio="none">
          <path d={points.map((point, index) => `${index ? "L" : "M"}${point.x} ${point.y}`).join("")} />
        </svg>
        {points.map((point, index) => (
          <i key={index} data-last={index === points.length - 1} style={{ left: `${point.x}%`, top: `${point.y}%` }} />
        ))}
      </span>
      <span className="ends">
        {[given[0], given[given.length - 1]].map((point, index) => (
          <small key={index}>
            {dateLabel(point.at)}
            {index === 0 ? <>: <b>{bare(point.value, unit)}</b></> : null}
          </small>
        ))}
      </span>
    </span>
  );
}

/** Two recordings side by side. Two numbers are not a trend, so no line is drawn between them. */
export const TwoValues = ({ first, latest, unit }: { first: Point; latest: Point; unit: string }) => (
  <span className="two">
    {[first, latest].map((point, index) => (
      <span key={index}>
        <small>{dateLabel(point.at)}</small>
        <b>{bare(point.value, unit)}</b> <Units text={UNIT_WORDS[unit] ?? ""} />
      </span>
    ))}
  </span>
);

export const withWords = (value: number, unit: string) => `${bare(value, unit)}${UNIT_WORDS[unit] ? ` ${UNIT_WORDS[unit]}` : ""}`;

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
    <section className="panel trend">
      <div>
      <h2>{basis}, over time</h2>
      {trends.length > 1 ? (
        <Tabs items={trends.map((item) => ({ key: item.label, name: item.label }))} chosen={trend.label} onChoose={(label) => setChosen(trends.findIndex((item) => item.label === label))} />
      ) : (
        <h3>{trend.label}</h3>
      )}
      <p className="soft">{trend.about}.</p>
      <div className="readout">
        <p>
          <b>{bare(point.value, unit)}</b> <Units text={UNIT_WORDS[unit] ?? ""} />
        </p>
        <p className="soft">
          {dateLabel(point.at)}
          {at === 0 ? ", the first one" : moved ? `, ${moved} than the first` : ", same as the first"}
        </p>
      </div>
      {example ? null : (
        <div className="hear">
          {point.mediaId ? <PlayButton media={{ id: point.mediaId }} name={`the recording from ${dateLabel(point.at)}`} /> : null}
          <Link className="link" href={`/recordings/${point.turnId}`}>
            Open the one from {dateLabel(point.at)}
          </Link>
        </div>
      )}
      </div>
      <div>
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
                <Units text={withWords(item.value, unit)} />
                {item.quality === "valid" ? "" : ", estimated"}
              </span>
            </li>
          ))}
        </ul>
      </details>
      </div>
    </section>
  );
}

// Two recordings -------------------------------------------------------------

/** On the page of an activity: what differs between the first and the latest, each number on its own. `told` is already in a chart above. */
export function FirstAndLatest({ comparison: { basis, first, latest, rows }, told }: { comparison: Comparison; told: string[] }) {
  const example = useContext(Example);
  const left = rows.filter((row) => !told.includes(row.label));
  const moved = left.filter((row) => change(row.first, row.latest, row.unit));
  const same = left.filter((row) => !moved.includes(row));
  if (moved.length === 0 && told.length > 0) return null;
  return (
    <section className="panel">
      <div className="title">
        <h2>{told.length > 0 ? `Also measured in ${basis}` : basis}</h2>
        <p className="soft small">The first and the latest recording. Higher isn’t always better.</p>
      </div>
      {example || told.length > 0 ? null : (
        <div className="pair">
          {[first, latest].map((side) => (
            <div key={side.turnId}>
              {side.mediaId ? <PlayButton media={{ id: side.mediaId }} name={`the one from ${dateLabel(side.at)}`} /> : null}
              <Link href={`/recordings/${side.turnId}`}>{dateLabel(side.at)}</Link>
            </div>
          ))}
        </div>
      )}
      {moved.length > 0 ? (
        <ul className="changes">
          {moved.map((row) => (
            <li key={row.metric}>
              <div>
                <h3>{row.label}</h3>
                <p className="soft small">
                  {change(row.first, row.latest, row.unit)} than on {dateLabel(first.at)}
                </p>
              </div>
              <TwoValues first={{ at: first.at, value: row.first }} latest={{ at: latest.at, value: row.latest }} unit={row.unit} />
            </li>
          ))}
        </ul>
      ) : null}
      {same.length > 0 ? <p className="soft small same">No change in {new Intl.ListFormat("en").format(same.map((row) => row.label.toLowerCase()))}.</p> : null}
    </section>
  );
}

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
                  {UNIT_WORDS[row.unit] ? <small><Units text={UNIT_WORDS[row.unit]} /></small> : null}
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
