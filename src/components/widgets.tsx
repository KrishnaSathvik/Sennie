"use client";

import Link from "next/link";
import { createContext, useContext, useState } from "react";
import { PlayButton } from "@/components/Clip";
import { DownIcon } from "@/components/icons";
import { Sources } from "@/components/TurnView";
import { write } from "@/lib/client/session";
import { clock, dateLabel, dayLabel, howLong } from "@/lib/client/when";
import { formatMetric, METRICS } from "@/lib/metrics";
import type { Comparison, Goal, Source, Widget } from "@/lib/types";

/** True on the example page, where nothing behind a chart exists, so nothing links, plays or saves. */
export const Example = createContext(false);

/** A value with its unit. How it reads depends only on the unit, so any metric with that unit will do. */
export function withUnit(value: number, unit: string): string {
  const metric = Object.values(METRICS).find((item) => item.unit === unit);
  return metric ? formatMetric(metric.id, value) : `${Math.round(value * 10) / 10} ${unit}`.trim();
}

function ToRecording({ turnId, children, ...rest }: { turnId: string; children?: React.ReactNode } & Omit<React.ComponentProps<"a">, "href">) {
  return useContext(Example) ? (
    <span {...rest}>{children}</span>
  ) : (
    <Link href={`/recordings/${turnId}`} {...rest}>
      {children}
    </Link>
  );
}

function Stats({ items }: Extract<Widget, { type: "stats" }>) {
  return (
    <dl className="stats">
      {items.map((item) => (
        <div key={item.label}>
          <dt>{item.label}</dt>
          <dd>
            {item.value.startsWith("About ") ? <small>About</small> : null}
            {item.value.replace(" words a minute", "").replace(/^About /, "")}
            {item.value.endsWith(" words a minute") ? <small>words a minute</small> : null}
          </dd>
        </div>
      ))}
    </dl>
  );
}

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

function Trend({ label, unit, basis, points }: Extract<Widget, { type: "trend" }>) {
  if (points.length === 0) return null;
  const [low, middle, high] = scale(points.map((point) => point.value));
  const place = points.map((point, index) => ({
    ...point,
    x: points.length === 1 ? 50 : (index / (points.length - 1)) * 100,
    y: 100 - ((point.value - low) / (high - low)) * 100,
    sure: point.quality === "valid",
  }));
  const guess = place.some((point) => !point.sure);
  const first = points[0];
  const last = points[points.length - 1];
  return (
    <figure>
      <h3>{unit === "wpm" ? `${label}, words a minute` : label}</h3>
      <p className="soft small">{basis}. One dot for each recording, oldest first.</p>
      <div className="chart">
        <div className="y" aria-hidden="true">
          {[high, middle, low].map((value) => (
            <span key={value}>{unit === "wpm" ? Math.round(value) : withUnit(value, unit)}</span>
          ))}
        </div>
        <div className="plot">
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
            <path d={place.map((point, index) => `${index ? "L" : "M"}${point.x} ${point.y}`).join("")} />
          </svg>
          {place.map((point, index) => {
            const value = `${withUnit(point.value, unit)}${point.sure ? "" : ", estimated"}`;
            return (
              <ToRecording
                key={`${point.turnId}-${index}`}
                turnId={point.turnId}
                className="dot"
                data-sure={point.sure}
                data-edge={point.x < 25 ? "start" : point.x > 75 ? "end" : undefined}
                style={{ left: `${point.x}%`, top: `${point.y}%` }}
                aria-label={`${dateLabel(point.at)}: ${value}`}
              >
                <span aria-hidden="true">
                  {value}
                  <br />
                  {dateLabel(point.at)}
                </span>
              </ToRecording>
            );
          })}
        </div>
        <div className="x" aria-hidden="true">
          <span>{dateLabel(first.at)}</span>
          {points.length > 1 ? <span>{dateLabel(last.at)}</span> : null}
        </div>
      </div>
      {guess ? (
        <p className="key">
          <i /> Open dots are estimated
        </p>
      ) : null}
      <details className="more">
        <summary>
          Show the numbers <DownIcon />
        </summary>
        <ul className="rows">
          {points.map((point, index) => (
            <li key={index}>
              <ToRecording turnId={point.turnId}>{dateLabel(point.at)}</ToRecording>
              <span>
                {withUnit(point.value, unit)}
                {point.quality === "valid" ? "" : ", estimated"}
              </span>
            </li>
          ))}
        </ul>
      </details>
    </figure>
  );
}

export function ComparisonTable({ comparison }: { comparison: Comparison }) {
  const { basis, first, latest, rows } = comparison;
  return (
    <div>
      <h3>Then and now</h3>
      <p className="soft small">{basis}</p>
      <table>
        <thead>
          <tr>
            <th scope="col">Measured</th>
            <th scope="col">
              <ToRecording turnId={first.turnId}>First, {dateLabel(first.at)}</ToRecording>
            </th>
            <th scope="col">
              <ToRecording turnId={latest.turnId}>Latest, {dateLabel(latest.at)}</ToRecording>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.metric}>
              <th scope="row">{row.label}</th>
              <td>{withUnit(row.first, row.unit)}</td>
              <td>{withUnit(row.latest, row.unit)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const SHORT_LIST = 6;

function Sessions({ items }: Extract<Widget, { type: "sessions" }>) {
  const [all, setAll] = useState(false);
  const longest = Math.max(1, ...items.map((item) => item.seconds));
  return (
    <div>
      <h3>Recordings</h3>
      <ul className="rows">
        {items.slice(0, all ? undefined : SHORT_LIST).map((item, index) => (
          <li key={index}>
            <span className="first">
              <ToRecording turnId={item.turnId}>{item.title}</ToRecording>
              <small>{dayLabel(item.at)}</small>
              {item.seconds > 0 ? <span className="len" style={{ width: `${(item.seconds / longest) * 100}%` }} /> : null}
            </span>
            {item.seconds > 0 ? <span>{howLong(item.seconds)}</span> : null}
          </li>
        ))}
      </ul>
      {items.length > SHORT_LIST && !all ? (
        <button className="link" type="button" onClick={() => setAll(true)}>
          Show all {items.length}
        </button>
      ) : null}
    </div>
  );
}

function Topics({ items }: Extract<Widget, { type: "topics" }>) {
  return (
    <div>
      <h3>What came up</h3>
      <ul className="rows">
        {items.map((item) => (
          <li key={item.name}>
            <span>{item.name}</span>
            <span>{item.count === 1 ? "once" : item.count === 2 ? "twice" : `${item.count} times`}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Moments({ items }: Extract<Widget, { type: "moments" }>) {
  const example = useContext(Example);
  return (
    <div>
      <h3>Saved moments</h3>
      <ul className="rows">
        {items.map((item) => (
          <li key={item.id}>
            {example ? null : <PlayButton media={{ id: item.mediaId }} name={item.note || "this moment"} at={item.startMs / 1000} />}
            <span className="first">
              <ToRecording turnId={item.turnId}>{item.note || "A moment"}</ToRecording>
              <small>
                At {clock(item.startMs / 1000)}, saved {dateLabel(item.createdAt)}
              </small>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function SourceList({ items: start }: Extract<Widget, { type: "sources" }>) {
  const example = useContext(Example);
  const [items, setItems] = useState<Source[]>(start);
  return (
    <div>
      <h3>Sources</h3>
      <Sources items={items} fixed={example} onChange={setItems} />
    </div>
  );
}

function Projects({ items }: Extract<Widget, { type: "projects" }>) {
  return (
    <div>
      <h3>Projects</h3>
      <ul className="rows">
        {items.map((item) => (
          <li key={item.id}>
            <span className="first">
              <b style={{ color: "inherit" }}>{item.name}</b>
              <small>
                {item.sessions} {item.sessions === 1 ? "session" : "sessions"}
                {item.seconds > 0 ? `, ${howLong(item.seconds)}` : ""}
              </small>
            </span>
            {item.turnIds.length > 0 ? <ToRecording turnId={item.turnIds[item.turnIds.length - 1]}>Open the latest</ToRecording> : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Goals({ items: start }: Extract<Widget, { type: "goals" }>) {
  const example = useContext(Example);
  const [items, setItems] = useState<Goal[]>(start);
  const [problem, setProblem] = useState(false);

  async function change(goal: Goal, status: Goal["status"] | null) {
    const before = items;
    setProblem(false);
    setItems((list) => (status ? list.map((item) => (item.id === goal.id ? { ...item, status } : item)) : list.filter((item) => item.id !== goal.id)));
    try {
      await (status ? write("PATCH", `goals/${goal.id}`, { status }) : write("DELETE", `goals/${goal.id}`));
    } catch {
      setItems(before);
      setProblem(true);
    }
  }

  if (items.length === 0) return null;
  return (
    <div>
      <h3>Goals</h3>
      <ul className="rows">
        {items.map((goal) => (
          <li key={goal.id} className="yesno">
            <span className="first">
              {goal.content}
              <small>{goal.status === "suggested" ? "I think I heard this one. Is it a goal of yours?" : goal.status === "done" ? "Done" : "Working on it"}</small>
            </span>
            {example || goal.status === "done" ? null : goal.status === "suggested" ? (
              <div>
                <button type="button" aria-label={`Yes, ${goal.content} is my goal`} onClick={() => void change(goal, "active")}>
                  Yes
                </button>
                <button type="button" aria-label={`No, ${goal.content} is not my goal`} onClick={() => void change(goal, null)}>
                  No
                </button>
              </div>
            ) : (
              <div>
                <button type="button" aria-label={`${goal.content} is done`} onClick={() => void change(goal, "done")}>
                  Done
                </button>
                <button type="button" aria-label={`Remove ${goal.content}`} onClick={() => void change(goal, null)}>
                  Remove
                </button>
              </div>
            )}
          </li>
        ))}
      </ul>
      {problem ? <p className="problem small" role="alert">That did not save. Try again.</p> : null}
    </div>
  );
}

const REGISTRY: { [K in Widget["type"]]: React.ComponentType<Extract<Widget, { type: K }>> } = {
  stats: Stats,
  trend: Trend,
  compare: ComparisonTable,
  sessions: Sessions,
  topics: Topics,
  moments: Moments,
  sources: SourceList,
  projects: Projects,
  goals: Goals,
};

/** Draws what it knows and leaves out anything else. */
export function Widgets({ items }: { items: Widget[] }) {
  return (
    <div className="widgets">
      {items.map((widget, index) => {
        if (!Object.hasOwn(REGISTRY, widget.type)) return null;
        if ("items" in widget && widget.items.length === 0) return null;
        const Draw = REGISTRY[widget.type] as React.ComponentType<Widget>;
        return <Draw key={index} {...widget} />;
      })}
    </div>
  );
}
