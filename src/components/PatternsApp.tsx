"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useContext, useEffect, useState } from "react";
import { ActivityBadge, Badge, MadeBadge } from "@/components/Badge";
import { activityHref, bare, between, Calendar, Example, MiniTrend, OverTime, plural, TwoValues, UNIT_WORDS, waysOf } from "@/components/charts";
import { Flow } from "@/components/Flow";
import { CalendarIcon, CameraIcon, ChatIcon, FilmIcon, MicIcon, NextIcon, NoteIcon, SoundIcon, SparkIcon, TrendIcon, VoiceIcon } from "@/components/icons";
import { Shell } from "@/components/Shell";
import { FAMILY_OF, PRACTICE_KINDS } from "@/lib/activities";
import { CHANGED, read } from "@/lib/client/session";
import { dayLabel } from "@/lib/client/when";
import { localMoment } from "@/lib/dates";
import { METRICS } from "@/lib/metrics";
import { buildPatterns, duration } from "@/lib/patterns";
import { samplePatterns } from "@/lib/sample";
import type { Counts, MadeItem, MadeSummary, PatternSection, PatternsView, Period } from "@/lib/types";

export const PERIODS: Period[] = ["week", "month", "all"];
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

  const stale = view !== null && view.period !== period;
  return (
    <Shell>
      {example ? <ExampleNote /> : null}
      <main className="page patterns">
        <div>
          {failed ? (
            <>
              <h1>That did not load.</h1>
              <p className="lead">Check your connection and open this page again.</p>
            </>
          ) : view?.empty ? (
            <Nothing />
          ) : (
            <>
              <header className="heading">
                <div>
                  <h1>Patterns</h1>
                  {view ? <p className="soft">{between(view.starts, view.ends)}</p> : null}
                </div>
                <Periods options={PERIODS} chosen={period} onChoose={(item) => router.replace(`/patterns?period=${item}${example ? "&example" : ""}`, { scroll: false })} />
              </header>
              {view ? (
                <Example.Provider value={view.sample}>
                  <div style={{ opacity: stale ? 0.5 : 1 }} aria-busy={stale} key={`${view.period}${view.starts}`}>
                    <View view={view} />
                  </div>
                </Example.Provider>
              ) : (
                <Waiting />
              )}
            </>
          )}
        </div>
      </main>
    </Shell>
  );
}

const COMING = [
  { icon: ChatIcon, name: "Your activities", text: "Revisit what you’ve been exploring.", family: "talks" },
  { icon: TrendIcon, name: "Your progress", text: "See changes in your practice over time.", family: "music" },
  { icon: SparkIcon, name: "Your creations", text: "Find the things you’ve made together.", family: "asking" },
];

/** Before the first talk there is nothing to show, and nothing is made up to fill it. */
function Nothing() {
  return (
    <>
      <h1>Patterns</h1>
      <div className="nothing">
        <Flow />
        <h2>See how things unfold.</h2>
        <p className="lead">Your practice, discoveries and creations will come together here as you use Sennie.</p>
        <ul>
          {COMING.map(({ icon, name, text, family }) => (
            <li key={name} data-family={family}>
              <Badge icon={icon} />
              <h3>{name}</h3>
              <p className="soft small">{text}</p>
            </li>
          ))}
        </ul>
        <Link className="btn" href="/talk">
          Start a conversation
        </Link>
        <Link className="link" href="/patterns?example">
          Explore an example
        </Link>
        <p className="soft small">Private conversations never appear here.</p>
      </div>
    </>
  );
}

/** Nobody has an account before their first talk, and then there is nothing of theirs. The example is made up here and never comes from the server. */
export async function readPatterns(period: Period, example: boolean): Promise<PatternsView> {
  const today = localMoment(zone()).day;
  if (example) return samplePatterns(today, period);
  return (await read<PatternsView>(`patterns?${new URLSearchParams({ period, zone: zone() })}`)) ?? buildPatterns({ turns: [], goals: [], made: [] }, today, period);
}

/** Above the page, not in it, so that it stays in sight and nothing ever slides under it. */
export const ExampleNote = () => (
  <div className="example" role="note">
    <p>Example data</p>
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

const NAMES: Record<Period, string> = { week: "7 days", month: "30 days", all: "All time" };

export function Periods({ options, chosen, onChoose }: { options: Period[]; chosen: Period; onChoose: (item: Period) => void }) {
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
  const { counts, sections, made, calendar, period } = view;
  const today = localMoment(zone()).day;
  if (counts.conversations === 0 && !made)
    return (
      <section>
        <h2>Nothing in the last {period === "week" ? "7" : "30"} days</h2>
        <p className="lead">What you did before is under “All time”.</p>
      </section>
    );
  const ways = waysOf(counts);
  // On a single day, the day itself says the same.
  const several = counts.activeDays > 1 && ways.length > 1;
  return (
    <>
      {view.lookingBack ? (
        <section className="back">
          <h2>Looking back</h2>
          <p>{view.lookingBack[0]}</p>
          {view.lookingBack.length > 1 ? <p className="soft">{view.lookingBack.slice(1).join(" ")}</p> : null}
        </section>
      ) : null}
      <Overview counts={counts} />
      <OverTime view={view} today={today} />
      {several ? (
        <section>
          <div className="title">
            <h2>How you use Sennie</h2>
            <p className="soft small">One conversation can have several of these.</p>
          </div>
          <ul className="ways">
            {ways.map((way) => (
              <li key={way.key}>
                <Badge icon={WAYS[way.key].icon} />
                <b>{way.count}</b>
                <span>{WAYS[way.key].name}
                  {way.count === 1 ? "" : "s"}</span>
                {way.seconds > 0 ? <small>{duration(way.seconds)}</small> : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {calendar ? <Calendar days={calendar} view={view} today={today} /> : null}
      {sections.length > 0 ? (
        <section>
          <h2>Your activities</h2>
          <ul className="cards">
            {sections.map((section) => (
              <li key={`${section.kind}${section.label}`}>
                <Card section={section} period={period} />
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <Progress sections={sections} period={period} />
      {made ? <Created made={made} /> : null}
      <p className="soft small foot">
        Private conversations never appear here. Turn measuring off or delete your data any time in <Link href="/settings">Settings</Link>.
      </p>
    </>
  );
}

/** One word each, or nearly, so that it fits on one line. */
const WAYS = { live: { icon: VoiceIcon, name: "Live call" }, text: { icon: ChatIcon, name: "Message" }, audio: { icon: MicIcon, name: "Recording" }, video: { icon: FilmIcon, name: "Video" }, photo: { icon: CameraIcon, name: "Photo" } };

/** Up to four numbers. The first two fit everyone, the others are whatever this person does most. */
function Overview({ counts }: { counts: Counts }) {
  const tiles = [
    { icon: CalendarIcon, label: counts.activeDays === 1 ? "Active day" : "Active days", value: String(counts.activeDays), has: counts.activeDays },
    { icon: ChatIcon, label: counts.conversations === 1 ? "Conversation" : "Conversations", value: String(counts.conversations), has: counts.conversations },
    { icon: VoiceIcon, label: "Live voice", value: duration(counts.liveSeconds), has: counts.liveSeconds },
    { icon: NoteIcon, label: counts.practice === 1 ? "Practice session" : "Practice sessions", value: String(counts.practice), has: counts.practice },
    { icon: SoundIcon, label: "Recorded audio", value: duration(counts.audioSeconds), has: counts.audioSeconds },
    { icon: SparkIcon, label: counts.made === 1 ? "Thing made" : "Things made", value: String(counts.made), has: counts.made },
    { icon: FilmIcon, label: "Video", value: duration(counts.videoSeconds), has: counts.videoSeconds },
    { icon: CameraIcon, label: counts.photos === 1 ? "Photo" : "Photos", value: String(counts.photos), has: counts.photos },
  ].filter((tile) => tile.has > 0);
  return <Tiles items={tiles.slice(0, 4)} />;
}

export function Tiles({ items }: { items: { icon: () => React.ReactNode; label: string; value: string }[] }) {
  return (
    <dl className="stats" data-count={items.length}>
      {items.map(({ icon: Icon, label, value }) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>
            <Icon />
            {value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** One activity in short: the time for something practiced and recorded, otherwise how often. */
function Card({ section, period }: { section: PatternSection; period: Period }) {
  const example = useContext(Example);
  const numbers = section.widgets.find((widget) => widget.type === "stats")?.items ?? [];
  const times = `${section.sessions} ${(numbers[0]?.label ?? "Conversations").toLowerCase()}`;
  const days = numbers.find((item) => /^Days/.test(item.label))?.value;
  const on = days ? ` on ${days} days` : "";
  const timed = section.seconds > 0 && PRACTICE_KINDS.includes(section.kind);
  const recorded = section.seconds > 0 && `${duration(section.seconds)} recorded`;
  const rest = timed ? [times + on] : [on && `On ${days} days`, recorded];
  if (section.made.length > 0) rest.push(`${plural(section.made.length, "thing")} made`);
  return (
    <Link className="card" href={activityHref(section, period, example)} data-family={FAMILY_OF[section.kind]}>
      <span className="head">
        <ActivityBadge kind={section.kind} />
        <b>{section.title}</b>
        <NextIcon />
      </span>
      <span className="reading">
        <b>{timed ? duration(section.seconds) : section.sessions}</b> {timed ? "recorded" : times.replace(/^\d+ /, "")}
      </span>
      <small>
        {rest.filter(Boolean).join(" · ")}
        <small>Last: {dayLabel(section.latest).replace(/^(Today|Yesterday)$/, (day) => day.toLowerCase())}</small>
      </small>
    </Link>
  );
}

const PROGRESS_SHOWN = 4;

type Step = { section: PatternSection; basis: string; label: string; unit: string; points: { at: string; value: number }[]; estimated: boolean };

/** What was measured more than once in the same thing. It shows the numbers, and leaves what they mean to them. */
function Progress({ sections, period }: { sections: PatternSection[]; period: Period }) {
  const example = useContext(Example);
  const steps = sections.flatMap((section): Step[] => {
    const found = new Map<string, Step>();
    for (const widget of section.widgets) {
      if (widget.type === "trend" && !found.has(widget.basis))
        found.set(widget.basis, { section, basis: widget.basis, label: widget.label, unit: widget.unit, points: widget.points, estimated: widget.points.some((point) => point.quality !== "valid") });
      else if (widget.type === "compare" && !found.has(widget.comparison.basis)) {
        const { basis, first, latest, rows } = widget.comparison;
        const row = rows.find((item) => METRICS[item.metric]?.aggregate !== "sum");
        if (row) found.set(basis, { section, basis, label: row.label, unit: row.unit, points: [{ at: first.at, value: row.first }, { at: latest.at, value: row.latest }], estimated: false });
      }
    }
    return [...found.values()];
  });
  if (steps.length === 0) return null;
  return (
    <section>
      <div className="title">
        <h2>Your progress</h2>
        <p className="soft small">Higher isn’t always better.</p>
      </div>
      <ul className="cards wide">
        {steps.slice(0, PROGRESS_SHOWN).map(({ section, basis, label, unit, points, estimated }) => (
          <li key={`${section.kind}${basis}`}>
            <Link className="card" href={activityHref(section, period, example)} data-family={FAMILY_OF[section.kind]}>
              <span className="head">
                <ActivityBadge kind={section.kind} />
                <b>
                  {basis}
                  <small>{basis === section.title ? label : `${section.title} · ${label}`}</small>
                </b>
                <NextIcon />
              </span>
              {points.length > 2 ? (
                <>
                  <span className="reading">
                    <b>{bare(points[points.length - 1].value, unit)}</b> {UNIT_WORDS[unit]}
                  </span>
                  <MiniTrend points={points} unit={unit} />
                </>
              ) : (
                <TwoValues first={points[0]} latest={points[1]} unit={unit} />
              )}
              <small>
                {points.length} comparable recordings{estimated ? ", estimated from the sound" : ""}
              </small>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** What Sennie made and what became of it. Opening something is not finishing it, so they are told apart. */
function Created({ made: { made, used, finished, items } }: { made: MadeSummary }) {
  return (
    <section>
      <div className="title">
        <h2>Things you’ve made</h2>
        <p className="soft small">{[made > 0 && `${made} made`, used > 0 && `${used} used`, finished > 0 && `${finished} finished`].filter(Boolean).join(", ")}</p>
      </div>
      <MadeList items={items} />
    </section>
  );
}

/** Each opens where it was made, with what was done in it. In the example there is nothing to open. */
export function MadeList({ items }: { items: MadeItem[] }) {
  const example = useContext(Example);
  return (
    <ul className="cards practice">
      {items.map((item) => {
        const inside = (
          <>
            <span className="head">
              <MadeBadge kind={item.kind} />
              <b>
                {item.title}
                <small>{[item.kind, item.status, item.tries > 0 && (item.tries === 1 ? "1 recorded try" : `${item.tries} recorded tries`)].filter(Boolean).join(" · ")}</small>
              </b>
            </span>
            {example ? null : (
              <span className="open">
                Open {item.kind && item.kind !== "Interactive" ? item.kind.toLowerCase() : "it"} <NextIcon />
              </span>
            )}
          </>
        );
        return (
          <li key={item.root}>
            {example ? (
              <div className="card" data-family="asking">{inside}</div>
            ) : (
              <Link className="card" data-family="asking" href={`/talk?id=${item.conversationId}`}>{inside}</Link>
            )}
          </li>
        );
      })}
    </ul>
  );
}
