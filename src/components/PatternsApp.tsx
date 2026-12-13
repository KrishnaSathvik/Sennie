"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { BackIcon, LockIcon, PlayIcon, StopIcon } from "@/components/icons";
import { CHANGED, read } from "@/lib/client/session";
import { useClip, type Playing } from "@/lib/client/use-clip";
import { timeLabel } from "@/lib/client/when";
import { formatDay, localMoment } from "@/lib/dates";
import { samplePatterns } from "@/lib/sample";
import type { Moment, Patterns, TopicBar, Turn } from "@/lib/types";

const weekdays = ["M", "T", "W", "T", "F", "S", "S"] as const;
const levelFill = ["#dfe4fb", "#b3bef5", "#8092ee", "#4f65e4", "#1c2ea8"] as const;
const LOAD_FAILED = "Your patterns did not load. Check your connection and try again.";

function talked(seconds: number): string {
  const minutes = Math.max(1, Math.round(seconds / 60));
  if (seconds === 0) return "0 min";
  return minutes < 60 ? `${minutes} min` : `${(minutes / 60).toFixed(1)} hr`;
}

export function PatternsApp() {
  const day = useSearchParams().get("day");
  return day && /^\d{4}-\d{2}-\d{2}$/.test(day) ? <Day key={day} day={day} /> : <Overview />;
}

function Day({ day }: { day: string }) {
  const [turns, setTurns] = useState<Turn[] | null>(null);
  const [failed, setFailed] = useState(false);
  const clip = useClip();

  useEffect(() => {
    read<Turn[]>(`turns?day=${day}`).then((list) => setTurns(list ?? []), () => setFailed(true));
  }, [day]);

  return (
    <main className="column patterns">
      <Link className="text-back" href="/patterns">
        <BackIcon />
        Your patterns
      </Link>
      <h1>{formatDay(day, { month: "long", day: "numeric" })}</h1>
      {failed ? <p className="empty-copy">{LOAD_FAILED}</p> : null}
      {turns?.length === 0 ? <p className="empty-copy">No talk on this day.</p> : null}
      <ul className="day-talks">
        {turns?.map((turn) => {
          const when = timeLabel(turn.createdAt);
          const on = clip.playing?.key === turn.id;
          return (
            <li key={turn.id}>
              <button
                className="play"
                type="button"
                aria-pressed={on}
                aria-label={`Play ${when}`}
                onClick={() => void clip.toggle(turn.id, turn.id, when)}
              >
                {on ? <StopIcon /> : <PlayIcon />}
              </button>
              <div>
                <p className="when">{when}</p>
                <p className="you">{turn.transcript}</p>
                <p className="lilt-said">{turn.reply}</p>
              </div>
            </li>
          );
        })}
      </ul>
      {clip.playing ? <Player playing={clip.playing} onClose={clip.stop} /> : null}
    </main>
  );
}

function Overview() {
  const params = useSearchParams();
  const router = useRouter();
  const range = params.get("range") === "month" ? "month" : "week";
  const [patterns, setPatterns] = useState<Patterns | null>(null);
  const [failed, setFailed] = useState(false);
  const [sampleTapped, setSampleTapped] = useState<string | null>(null);
  const clip = useClip();

  useEffect(() => {
    let active = true;
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const load = () =>
      read<Patterns>(`patterns?zone=${encodeURIComponent(zone)}`).then(
        (data) => active && setPatterns(data ?? samplePatterns(localMoment(zone).day)),
        () => active && setFailed(true),
      );
    void load();
    window.addEventListener(CHANGED, load);
    return () => {
      active = false;
      window.removeEventListener(CHANGED, load);
    };
  }, []);

  if (!patterns) {
    return <main className="column patterns">{failed ? <p className="empty-copy">{LOAD_FAILED}</p> : null}</main>;
  }

  const { sample, days, bestDay, month } = patterns;
  const now = patterns.ranges[range];

  function play(key: string, label: string, moment: Moment) {
    if (moment.turnId) void clip.toggle(key, moment.turnId, label, moment.startAt);
    else setSampleTapped(sampleTapped === key ? null : key);
  }

  const playing: Playing | null =
    clip.playing ?? (sampleTapped ? { key: sampleTapped, label: "This is a sample. Your own clips play here.", elapsed: 0, failed: false } : null);

  return (
    <main className="column patterns">
      <div className="page-head">
        <p className="eyebrow">Your patterns</p>
        <div className="switch" role="group" aria-label="Range">
          {(["week", "month"] as const).map((option) => (
            <button
              key={option}
              type="button"
              aria-pressed={range === option}
              onClick={() => router.replace(option === "month" ? "/patterns?range=month" : "/patterns", { scroll: false })}
            >
              {option === "week" ? "Week" : "Month"}
            </button>
          ))}
        </div>
      </div>

      {sample ? <p className="sample-banner">Sample. Talk a few more times to see your own.</p> : null}

      <h1>{now.headline}</h1>

      <div className="numbers">
        <Figure value={String(now.talks)} caption={now.talks === 1 ? "talk" : "talks"} />
        <Figure value={talked(now.seconds)} caption="talked" />
        {now.lightestDay ? <Figure value={now.lightestDay} caption="lightest day" /> : null}
      </div>

      {days.some((day) => day.height !== null) ? (
        <section>
          <h2>Your last 7 days</h2>
          <p className="section-note">Taller means you sounded lighter.</p>
          <div className="bars" role="img" aria-label={bestDay ? `${bestDay} was the lightest of your last 7 days.` : "How light you sounded on each of your last 7 days."}>
            {days.map((day) => (
              <div key={day.date} className="bar-col">
                <div className="bar-track">
                  {day.height === null ? null : (
                    <div className="bar-fill" data-best={day.best ? "true" : "false"} style={{ height: `${day.height}%` }} />
                  )}
                </div>
                <span>{day.label}</span>
              </div>
            ))}
          </div>
          {bestDay ? <p className="section-end">{bestDay} was your lightest day.</p> : null}
        </section>
      ) : null}

      <section>
        <h2>How your month sounded</h2>
        <div className="legend" aria-hidden="true">
          <span>lighter</span>
          {levelFill.map((fill) => (
            <i key={fill} style={{ background: fill }} />
          ))}
          <span>heavier</span>
        </div>
        <div className="calendar">
          {weekdays.map((label, index) => (
            <span key={index} className="cal-label">
              {label}
            </span>
          ))}
          {month.days.map(({ date, number, level }, index) => (
            <button
              key={date}
              type="button"
              className="cal-day"
              disabled={level === null || sample}
              data-level={level ?? undefined}
              style={{
                gridColumnStart: index === 0 ? month.lead + 1 : undefined,
                background: level === null ? undefined : levelFill[level],
              }}
              aria-label={level === null ? `${month.name} ${number}, no talk` : `${month.name} ${number}, open that day`}
              onClick={() => router.push(`/patterns?day=${date}`)}
            >
              {number}
            </button>
          ))}
        </div>
      </section>

      <Topics title="What lifts you" tone="lift" items={now.lifts} onPlay={play} />
      <Topics title="What weighs on you" tone="" items={now.weighs} onPlay={play} />

      {now.times.length > 0 ? (
        <section>
          <h2>When you sound your best</h2>
          <div className="times">
            {now.times.map((item) => (
              <div key={item.name}>
                <div className="bar-track time-track">
                  <div className="bar-fill" style={{ height: `${item.amount}%` }} />
                </div>
                <span>{item.name}</span>
              </div>
            ))}
          </div>
          <p className="section-end">{now.timesNote}</p>
        </section>
      ) : null}

      {now.returning.length > 0 ? (
        <section>
          <h2>What you keep coming back to</h2>
          <ul className="returns">
            {now.returning.map((item) => (
              <li key={item.name}>
                <span>{item.name}</span>
                <span className="count">{item.count} times</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {now.mismatches.length > 0 ? (
        <section>
          <h2>Said fine, didn’t sound fine</h2>
          <ul className="cards">
            {now.mismatches.map((item, index) => {
              const key = `mismatch-${item.turnId ?? index}`;
              return (
                <li key={key}>
                  <button
                    className="play"
                    type="button"
                    aria-pressed={playing?.key === key}
                    aria-label={`Play “${item.quote}”`}
                    onClick={() => play(key, item.when, item)}
                  >
                    {playing?.key === key ? <StopIcon /> : <PlayIcon />}
                  </button>
                  <div>
                    <p className="quote">“{item.quote}”</p>
                    <p className="when">{item.when}</p>
                    <p className="note">{item.note}</p>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      <p className="privacy">
        <LockIcon />
        Only you can see this, and you can delete it any time.
      </p>

      {playing ? (
        <Player
          playing={playing}
          onClose={() => {
            clip.stop();
            setSampleTapped(null);
          }}
        />
      ) : null}
    </main>
  );
}

function Figure({ value, caption }: { value: string; caption: string }) {
  return (
    <div>
      <p className="figure">{value}</p>
      <p className="caption">{caption}</p>
    </div>
  );
}

function Topics({ title, tone, items, onPlay }: { title: string; tone: string; items: TopicBar[]; onPlay: (key: string, label: string, moment: Moment) => void }) {
  if (items.length === 0) return null;
  return (
    <section>
      <h2>{title}</h2>
      <ul className="meters">
        {items.map((item) => (
          <li key={item.name}>
            <button type="button" className="meter-button" aria-label={`Play a talk about ${item.name}`} onClick={() => onPlay(`${title}-${item.name}`, item.name, item)}>
              <span>{item.name}</span>
              <span className="meter">
                <span className={`meter-fill ${tone}`} style={{ width: `${item.amount}%` }} />
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Player({ playing, onClose }: { playing: Playing; onClose: () => void }) {
  const at = Math.floor(playing.elapsed);
  return (
    <div className="player">
      <button className="play play-on-ink" type="button" aria-label="Stop" onClick={onClose}>
        <StopIcon />
      </button>
      <div>
        <p>{playing.label}</p>
        <p className="player-meta" role={playing.failed ? "status" : undefined}>
          {playing.failed ? "That clip did not play. Try again." : `${Math.floor(at / 60)}:${String(at % 60).padStart(2, "0")}`}
        </p>
      </div>
    </div>
  );
}
