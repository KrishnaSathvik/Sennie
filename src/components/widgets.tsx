"use client";

import Link from "next/link";
import { useContext, useState } from "react";
import { Example, FirstAndLatest, plural, Trends, withWords } from "@/components/charts";
import { PlayButton } from "@/components/Clip";
import { CalendarIcon, ChatIcon, ClockIcon, SoundIcon } from "@/components/icons";
import { MadeList, Tiles } from "@/components/PatternsApp";
import { Units } from "@/components/Units";
import { Sources } from "@/components/TurnView";
import { PRACTICE_KINDS } from "@/lib/activities";
import { write } from "@/lib/client/session";
import { clock, dateLabel, dayLabel, howLong, timeLabel } from "@/lib/client/when";
import { METRICS } from "@/lib/metrics";
import type { Goal, PatternSection, Source, Widget } from "@/lib/types";

type Items<T extends Widget["type"]> = Extract<Widget, { type: T }> extends { items: infer I } ? I : never;

function ToRecording({ turnId, children }: { turnId: string; children: React.ReactNode }) {
  return useContext(Example) ? <span>{children}</span> : <Link href={`/recordings/${turnId}`}>{children}</Link>;
}

const SHORT_LIST = 6;

/** Each recording, and each conversation that has none. `heard` is what was measured in it, the number the page leads with. */
function Sessions({ items, every, practiced, heard }: { items: Items<"sessions">; every: number; practiced: boolean; heard: Map<string, string> }) {
  const example = useContext(Example);
  const [all, setAll] = useState(false);
  return (
    <section className="panel">
      <h2>{practiced ? "Practice history" : items.every((item) => item.mediaId) ? "Recordings" : items.some((item) => item.mediaId) ? "Recordings and conversations" : "Conversations"}</h2>
      <ul className="rows">
        {items.slice(0, all ? undefined : SHORT_LIST).map((item) => (
          <li key={item.turnId}>
            {!example && item.mediaId ? <PlayButton media={{ id: item.mediaId }} name={`${item.title}, ${dayLabel(item.at)}`} /> : null}
            <span className="first">
              {example ? item.title : <Link href={item.mediaId ? `/recordings/${item.turnId}` : `/talk?id=${item.conversationId}`}>{item.title || "Conversation"}</Link>}
              <small>
                <Units text={[`${dayLabel(item.at)}${example ? "" : `, ${timeLabel(item.at)}`}`, item.seconds > 0 && `${item.rough ? "about " : ""}${howLong(item.seconds)}`, heard.get(item.turnId)].filter(Boolean).join(" · ")} />
              </small>
            </span>
            {!example && item.mediaId ? (
              <Link className="aside" href={`/talk?id=${item.conversationId}`} aria-label={`The conversation with ${item.title || "this recording"}`}>
                <ChatIcon />
              </Link>
            ) : null}
          </li>
        ))}
      </ul>
      {items.length > SHORT_LIST && !all ? (
        <button className="link" type="button" onClick={() => setAll(true)}>
          Show all {items.length}
        </button>
      ) : all && every > items.length ? (
        <p className="soft small">The latest {items.length}.</p>
      ) : null}
    </section>
  );
}

/** Numbers about all of it together, each with what it means. */
const Measured = ({ items }: { items: Items<"stats"> }) => (
  <section className="panel">
    <h2>Measured</h2>
    <ul className="rows">
      {items.map((item) => (
        <li key={item.label}>
          <span className="first">
            {item.label}
            <small>{item.about}.</small>
          </span>
          <span><Units text={item.value} /></span>
        </li>
      ))}
    </ul>
  </section>
);

const Topics = ({ items }: { items: Items<"topics"> }) => (
  <section className="panel">
    <h2>What came up</h2>
    <ul className="rows">
      {items.map((item) => (
        <li key={item.name}>
          <span>{item.name}</span>
          <span>{item.count === 2 ? "twice" : `${item.count} times`}</span>
        </li>
      ))}
    </ul>
  </section>
);

function Moments({ items }: { items: Items<"moments"> }) {
  const example = useContext(Example);
  return (
    <section className="panel">
      <h2>Saved moments</h2>
      <ul className="rows">
        {items.map((item) => (
          <li key={item.id}>
            {example ? null : <PlayButton media={{ id: item.mediaId }} name={item.note || "this moment"} at={item.startMs / 1000} />}
            <span className="first">
              <ToRecording turnId={item.turnId}>{item.note || "A moment"}</ToRecording>
              <small>
                {dateLabel(item.createdAt)}, starts at {clock(item.startMs / 1000)}
              </small>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function SavedSources({ items: start }: { items: Source[] }) {
  const example = useContext(Example);
  const [items, setItems] = useState<Source[]>(start);
  return (
    <section className="panel">
      <h2>Saved links</h2>
      <Sources items={items} fixed={example} onChange={setItems} />
    </section>
  );
}

const Projects = ({ items }: { items: Items<"projects"> }) => (
  <section className="panel">
    <h2>Projects</h2>
    <ul className="rows">
      {items.map((item) => (
        <li key={item.id}>
          <span className="first">
            {item.turnIds.length > 0 ? <ToRecording turnId={item.turnIds[0]}>{item.name}</ToRecording> : item.name}
            <small>
              {plural(item.sessions, "time")}
              {item.seconds > 0 ? `, ${howLong(item.seconds)}` : ""}
            </small>
          </span>
        </li>
      ))}
    </ul>
  </section>
);

function Goals({ items: start }: { items: Goal[] }) {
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
    <section className="panel">
      <h2>Goals</h2>
      <ul className="rows goals">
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
                  Mark done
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
    </section>
  );
}

const TILE = [
  { of: /^Session|^Conversation/, icon: ChatIcon },
  { of: /^Day/, icon: CalendarIcon },
  { of: /^Recording/, icon: SoundIcon },
];

/** Everything about one activity: the numbers, what changed, what was done, and what came of it. */
export function Detail({ section }: { section: PatternSection }) {
  const all = <T extends Widget["type"]>(type: T) => section.widgets.filter((item): item is Extract<Widget, { type: T }> => item.type === type);
  const list = <T extends Widget["type"]>(type: T) => all(type).flatMap((item) => (item as { items?: unknown[] }).items ?? []) as Items<T>;
  const stats = list("stats");
  const compared = all("compare").map((item) => item.comparison);
  const trends = Map.groupBy(all("trend").filter((item) => item.points.length > 0), (item) => item.basis);
  const [sessions, topics, moments, sources, projects, goals] = [list("sessions"), list("topics"), list("moments"), list("sources"), list("projects"), list("goals")];
  const told = new Set([...all("trend").map((item) => item.label), ...compared.flatMap((item) => item.rows.map((row) => row.label))]);
  const measured = stats.filter((item) => item.about && !told.has(item.label));
  // As many recordings as sessions says nothing new.
  const tiles = stats.filter((item) => !item.about && !(item.label.startsWith("Recording") && item.value === stats[0].value));
  const heard = new Map<string, string>();
  for (const [, [{ points, unit }]] of trends) for (const point of points) heard.set(point.turnId, withWords(point.value, unit));
  for (const { first, latest, rows } of compared) {
    const row = rows.find((item) => METRICS[item.metric]?.aggregate !== "sum");
    for (const [turnId, value] of row ? ([[first.turnId, row.first], [latest.turnId, row.latest]] as const) : []) if (!heard.has(turnId)) heard.set(turnId, withWords(value, row!.unit));
  }
  return (
    <>
      <Tiles items={tiles.map((item) => ({ ...item, icon: TILE.find(({ of }) => of.test(item.label))?.icon ?? ClockIcon }))} />
      {[...trends].map(([basis, found]) => (
        <Trends key={basis} basis={basis} trends={found} />
      ))}
      {compared.map((comparison) => (
        <FirstAndLatest key={comparison.basis} comparison={comparison} told={(trends.get(comparison.basis) ?? []).map((item) => item.label)} />
      ))}
      {sessions.length > 0 ? <Sessions items={sessions} every={section.sessions} practiced={PRACTICE_KINDS.includes(section.kind)} heard={heard} /> : null}
      {section.made?.length > 0 ? (
        <section>
          <h2>Created for you</h2>
          <MadeList items={section.made} />
        </section>
      ) : null}
      <div className="beside-each">
        {goals.length > 0 ? <Goals items={goals} /> : null}
        {moments.length > 0 ? <Moments items={moments} /> : null}
        {projects.length > 0 ? <Projects items={projects} /> : null}
        {topics.length > 0 ? <Topics items={topics} /> : null}
        {sources.length > 0 ? <SavedSources items={sources} /> : null}
        {measured.length > 0 ? <Measured items={measured} /> : null}
      </div>
    </>
  );
}
