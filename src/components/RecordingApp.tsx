"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { Bars, Clip, PlayButton } from "@/components/Clip";
import { BackIcon, DownIcon, EditIcon } from "@/components/icons";
import { Shell } from "@/components/Shell";
import { Heard, Say, Sources } from "@/components/TurnView";
import { CorrectSheet, DeleteSheet, MomentSheet } from "@/components/TurnSheets";
import { Compare } from "@/components/charts";
import { Units } from "@/components/Units";
import { Waiting } from "@/components/PatternsApp";
import { nameOf } from "@/lib/activities";
import { usePlayer } from "@/lib/client/player";
import { api, write } from "@/lib/client/session";
import { clock, dateLabel, dayLabel, timeLabel } from "@/lib/client/when";
import { formatMetric, METRICS, showFirst } from "@/lib/metrics";
import { shorten } from "@/lib/titles";
import type { Activity, Artifacts, Comparison, Measurement, Media, Moment, RecordingView, Turn } from "@/lib/types";

const POLL = 4000;

export function RecordingApp({ turnId }: { turnId: string }) {
  const router = useRouter();
  const [view, setView] = useState<RecordingView | "missing" | "failed" | null>(null);
  const [correcting, setCorrecting] = useState<Activity | null>(null);
  const [removing, setRemoving] = useState(false);

  const load = useCallback(async () => {
    const response = await api(`recordings/${turnId}`);
    if (response.status === 404 || response.status === 401) return setView("missing");
    if (!response.ok) throw new Error(String(response.status));
    setView(await response.json());
  }, [turnId]);

  useEffect(() => {
    load().catch(() => setView("failed"));
  }, [load]);

  const found = typeof view === "object" ? view : null;
  const working = found?.analysis === "queued" || found?.analysis === "running";
  useEffect(() => {
    if (!working) return;
    const timer = window.setInterval(() => void load().catch(() => {}), POLL); // A missed check is made up by the next one.
    return () => window.clearInterval(timer);
  }, [load, working]);

  if (!found) {
    return (
      <Shell>
        <main className="page">
          <div className="narrow">
            {view === null ? (
              <Waiting title="Recording" />
            ) : (
              <>
                <h1>{view === "missing" ? "That recording isn’t here." : "That did not load."}</h1>
                <p className="lead">{view === "missing" ? "It may have been deleted, or belong to another account." : "Check your connection and open this page again."}</p>
              </>
            )}
          </div>
        </main>
      </Shell>
    );
  }

  const { turn, analysis, artifacts, measurements, moments, comparable } = found;
  const change = (next: Turn) => setView({ ...found, turn: next });
  const title = turn.activities[0]?.title || shorten(turn.request, 80) || "A recording";
  const piece = turn.activities.find((item) => item.target && !item.excluded);
  return (
    <Shell>
      <main className="page">
        <div>
          <Link className="link back-link" href={`/talk?id=${turn.conversationId}`}>
            <BackIcon /> Conversation
          </Link>
          <h1>{title}</h1>
          <p className="lead">
            {dayLabel(turn.createdAt)}, {timeLabel(turn.createdAt)}
          </p>
          <div className="lilt-said" style={{ margin: 0 }}>
            <div className="under">
              {turn.activities.map((item) => (
                <button key={item.id} className="chip" type="button" data-out={item.excluded} aria-label={`${nameOf(item)}. Correct this`} onClick={() => setCorrecting(item)}>
                  <span>{item.target ?? nameOf(item)} <EditIcon /></span>
                </button>
              ))}
              <button type="button" aria-haspopup="dialog" onClick={() => setRemoving(true)}>
                Delete
              </button>
            </div>
          </div>

          <div className="split">
          <div>
          {turn.media.map((media) => (
            <Sound
              key={media.id}
              turnId={turn.id}
              media={media}
              artifacts={artifacts[media.id]}
              moments={moments.filter((item) => item.mediaId === media.id)}
              onMoments={(next) => setView({ ...found, moments: [...moments.filter((item) => item.mediaId !== media.id), ...next] })}
            />
          ))}

          {turn.heard.length > 0 ? (
            <section>
              <h2>{turn.media.every((item) => item.kind === "audio") ? "What I heard" : "What I noticed"}</h2>
              <Heard notes={turn.heard} />
            </section>
          ) : null}

          <section>
            <h2>What we said</h2>
            {turn.request || turn.transcript ? (
              <div className="you-said">
                {turn.request ? <p>{turn.request}</p> : null}
                {turn.transcript ? <p>{turn.transcript}</p> : null}
              </div>
            ) : null}
            <div className="lilt-said">
              <Say text={turn.reply} />
            </div>
          </section>

          {turn.sources.length > 0 ? (
            <section>
              <h2>What I looked at</h2>
              <Sources items={turn.sources} onChange={(sources) => change({ ...turn, sources })} />
            </section>
          ) : null}

          </div>
          <div>
          <Measured analysis={analysis} measurements={measurements} turn={turn} onAgain={() => load().catch(() => {})} />
          {comparable.length > 0 || piece ? <Others turn={turn} comparable={comparable} piece={piece?.target ?? null} /> : null}
          </div>
          </div>
        </div>
      </main>
      {correcting ? (
        <CorrectSheet
          activity={correcting}
          onClose={() => setCorrecting(null)}
          onSaved={() => void load().catch(() => setView("failed"))}
        />
      ) : null}
      {removing ? <DeleteSheet turnId={turn.id} onClose={() => setRemoving(false)} onDeleted={() => router.push(`/talk?id=${turn.conversationId}`)} /> : null}
    </Shell>
  );
}

type SoundProps = { turnId: string; media: Media; artifacts?: Artifacts; moments: Moment[]; onMoments: (moments: Moment[]) => void };

/** One recording with its waveform, its notes if it has any, and the moments saved on it. */
function Sound({ turnId, media, artifacts, moments, onMoments }: SoundProps) {
  const { playing, play, stop } = usePlayer();
  const mine = playing?.mediaId === media.id ? playing : null;
  const [place, setPlace] = useState(0);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState(false);
  const elapsed = mine?.elapsed ?? place;
  useEffect(() => {
    if (mine) setPlace(mine.elapsed);
  }, [mine]);

  if (media.kind === "image") {
    return (
      <section>
        <Clip media={media} name="the photo you showed" big />
      </section>
    );
  }

  async function remove(moment: Moment) {
    setProblem(false);
    try {
      await write("DELETE", `moments/${moment.id}`);
      onMoments(moments.filter((item) => item.id !== moment.id));
    } catch {
      setProblem(true);
    }
  }

  const peaks = artifacts?.peaks ?? media.peaks;
  return (
    <section>
      {media.kind === "video" ? <Clip media={media} name="your video" big /> : null}
      <div className="wave sound">
        {media.kind === "audio" ? <PlayButton media={media} name="your recording" at={place < media.seconds - 0.5 ? place : 0} /> : null}
        <div className="track">
          <Bars peaks={peaks} share={elapsed / media.seconds} least={60} />
          {moments.map((item) => (
            <i key={item.id} className="mark" style={{ left: `${(item.startMs / 1000 / media.seconds) * 100}%` }} />
          ))}
          <input
            type="range"
            min={0}
            max={media.seconds}
            step={0.5}
            value={elapsed}
            aria-label="Place in the recording"
            aria-valuetext={`${clock(elapsed)} of ${clock(media.seconds)}`}
            onChange={(event) => {
              const to = Number(event.target.value);
              setPlace(to);
              if (mine) play(media.id, to);
            }}
          />
        </div>
      </div>
      <div className="rowtop soft small">
        <span>
          {clock(elapsed)} of {clock(media.seconds)}
        </span>
        <button className="link" type="button" onClick={() => setSaving(true)}>
          Save this moment
        </button>
      </div>
      {mine?.failed && media.kind === "audio" ? <p className="problem small" role="status">That did not play. Tap to try again.</p> : null}

      {artifacts?.notes?.length ? <NoteLine notes={artifacts.notes} seconds={media.seconds} elapsed={elapsed} onSeek={(to) => play(media.id, to)} /> : artifacts?.pitch?.midi.some((note) => note !== null) ? <PitchLine pitch={artifacts.pitch} seconds={media.seconds} elapsed={elapsed} onSeek={(to) => play(media.id, to)} /> : null}

      {moments.length > 0 ? (
        <>
          <h3 style={{ marginTop: 24 }}>Saved moments</h3>
          <ul className="rows">
            {moments.map((item) => (
              <li key={item.id}>
                <span className="first">
                  <button className="link" type="button" onClick={() => play(media.id, item.startMs / 1000)}>
                    {clock(item.startMs / 1000)}
                  </button>{" "}
                  {item.note}
                </span>
                <button className="link soft small" type="button" aria-label={`Remove the moment at ${clock(item.startMs / 1000)}`} onClick={() => void remove(item)}>
                  Remove
                </button>
              </li>
            ))}
          </ul>
          {problem ? <p className="problem small" role="alert">That did not go through. Try again.</p> : null}
        </>
      ) : null}
      {saving ? (
        <MomentSheet
          turnId={turnId}
          media={media}
          start={elapsed}
          onClose={() => {
            stop();
            setSaving(false);
          }}
          onSaved={(moment) => onMoments([...moments, moment].sort((a, b) => a.startMs - b.startMs))}
        />
      ) : null}
    </section>
  );
}

const noteName = (midi: number) => formatMetric("lowest_note", midi);

type Seek = { seconds: number; elapsed: number; onSeek: (seconds: number) => void };

/** Higher notes sit higher, left to right in time. A tap plays from there. With a keyboard, the waveform above does the same. */
function Roll({ title, low, high, seconds, elapsed, onSeek, children }: Seek & { title: string; low: number; high: number; children: React.ReactNode }) {
  return (
    <figure className="sound">
      <h3>{title}</h3>
      <p className="soft small">Higher notes sit higher. Tap anywhere to play from there.</p>
      <div className="chart">
        <div className="y" aria-hidden="true">
          <span>{noteName(high)}</span>
          <span>{noteName(low)}</span>
        </div>
        <div
          className="plot seek"
          onClick={(event) => {
            const box = event.currentTarget.getBoundingClientRect();
            onSeek(Math.max(0, Math.min(seconds - 0.5, ((event.clientX - box.left) / box.width) * seconds)));
          }}
        >
          <i className="hair" style={{ left: `${(elapsed / seconds) * 100}%` }} />
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" role="img" aria-label={`${title}, from ${noteName(low)} to ${noteName(high)} over ${clock(seconds)}`}>
            {children}
          </svg>
        </div>
        <div className="x" aria-hidden="true">
          <span>0:00</span>
          <span>{clock(seconds)}</span>
        </div>
      </div>
      <p className="key">Worked out from the sound, so some notes may be wrong.</p>
    </figure>
  );
}

function NoteLine({ notes, ...seek }: Seek & { notes: NonNullable<Artifacts["notes"]> }) {
  const low = Math.min(...notes.map((note) => note.midi)) - 1;
  const high = Math.max(...notes.map((note) => note.midi)) + 1;
  const tall = 100 / (high - low);
  const { seconds } = seek;
  return (
    <Roll title="Notes" low={low + 1} high={high - 1} {...seek}>
      <g className="notesline">
        {notes.map((note, index) => (
          <rect
            key={index}
            x={(note.startMs / 1000 / seconds) * 100}
            width={Math.max(0.3, ((note.endMs - note.startMs) / 1000 / seconds) * 100)}
            y={100 - (note.midi - low + 0.4) * tall}
            height={tall * 0.8}
          />
        ))}
      </g>
    </Roll>
  );
}

function PitchLine({ pitch, ...seek }: Seek & { pitch: NonNullable<Artifacts["pitch"]> }) {
  const { seconds } = seek;
  const known = pitch.midi.filter((note) => note !== null);
  const low = Math.floor(known.reduce((least, note) => Math.min(least, note), Infinity));
  const high = Math.max(low + 1, Math.ceil(known.reduce((most, note) => Math.max(most, note), 0)));
  const every = Math.max(1, Math.floor(pitch.midi.length / 1500)); // More than the screen can show is only slow.
  let path = "";
  let drawing = false;
  for (let index = 0; index < pitch.midi.length; index += every) {
    const note = pitch.midi[index];
    if (note !== null) path += `${drawing ? "L" : "M"}${(((index * pitch.stepMs) / 1000 / seconds) * 100).toFixed(2)} ${(100 - ((note - low) / (high - low)) * 100).toFixed(1)}`;
    drawing = note !== null;
  }
  return (
    <Roll title="Pitch" low={low} high={high} {...seek}>
      <path d={path} style={{ stroke: "var(--you)" }} />
    </Roll>
  );
}

function Measured({ analysis, measurements, turn, onAgain }: { analysis: RecordingView["analysis"]; measurements: RecordingView["measurements"]; turn: Turn; onAgain: () => void }) {
  const [asking, setAsking] = useState(false);
  const [problem, setProblem] = useState(false);
  if (analysis === null) return null;
  // Said once when it goes for everything. The length is always known.
  const derived = measurements.flatMap(({ items }) => items.filter((item) => item.metric !== "activity_seconds"));
  const guessed = derived.length > 0 && derived.every((item) => item.quality !== "valid");
  async function again() {
    setAsking(true);
    setProblem(false);
    try {
      await write("POST", "analysis", { turnId: turn.id });
      onAgain();
    } catch {
      setProblem(true);
    } finally {
      setAsking(false);
    }
  }
  return (
    <section>
      <h2>Measured</h2>
      <div role="status">
        {analysis === "queued" || analysis === "running" ? <p className="lead">Still measuring this one. It shows up here when it’s done.</p> : null}
        {analysis === "failed" ? <p className="lead">This one could not be measured.</p> : null}
        {analysis === "done" && measurements.length === 0 ? <p className="lead">There was nothing in this one I could measure well enough to show you.</p> : null}
      </div>
      {analysis === "failed" ? (
        <div className="acts">
          <button className="btn quiet" type="button" disabled={asking} onClick={() => void again()}>
            Measure it again
          </button>
        </div>
      ) : null}
      {problem ? <p className="problem" role="alert">That did not go through. Try again.</p> : null}
      {guessed ? <p className="lead">Worked out from the sound, so these are estimates.</p> : null}
      {measurements.map(({ activityId, items }) => (
        <div key={activityId} style={{ marginTop: 18 }}>
          {measurements.length > 1 ? <h3>{turn.activities.find((item) => item.id === activityId)?.title}</h3> : null}
          <ul className="rows">
            {[...items].sort((a, b) => order(a) - order(b)).map((item) => (
              <Fact key={item.metric} item={item} marked={!guessed} />
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}

const order = ({ metric }: Measurement) => (METRICS[metric] ? showFirst(METRICS[metric]) : 4);

function Fact({ item, marked }: { item: Measurement; marked: boolean }) {
  return (
    <li>
      <details className="more first">
        <summary aria-label={`${item.label}. How it was measured`}>
          <b>
            {item.label} <DownIcon />
          </b>
          {METRICS[item.metric] ? <small>{METRICS[item.metric].about}.</small> : null}
        </summary>
        <small>How I got it: {item.method.charAt(0).toLowerCase() + item.method.slice(1)}.</small>
      </details>
      <span>
        <Units text={formatMetric(item.metric, item.value)} />
        {marked && item.quality !== "valid" ? <small>estimated</small> : null}
      </span>
    </li>
  );
}

function Others({ turn, comparable, piece }: { turn: Turn; comparable: RecordingView["comparable"]; piece: string | null }) {
  const [picked, setPicked] = useState("");
  const [comparison, setComparison] = useState<Comparison | "none" | "failed" | null>(null);
  const [reference, setReference] = useState<"open" | "busy" | "set" | "failed">("open");

  async function compare(other: string) {
    setPicked(other);
    setComparison(null);
    const item = comparable.find((entry) => entry.turnId === other);
    if (!item) return;
    const [first, latest] = item.at < turn.createdAt ? [other, turn.id] : [turn.id, other];
    try {
      const response = await api("compare", { method: "POST", body: JSON.stringify({ first, latest }) });
      if (response.status === 422) return setComparison("none");
      if (!response.ok) throw new Error(String(response.status));
      setComparison(await response.json());
    } catch {
      setComparison("failed");
    }
  }

  async function match() {
    setReference("busy");
    try {
      await write("PUT", "targets/reference", { turnId: turn.id });
      setReference("set");
    } catch {
      setReference("failed");
    }
  }

  return (
    <section>
      <h2>{piece ? `Other times with ${piece}` : "Other times"}</h2>
      {comparable.length > 0 ? (
        <label className="field" style={{ maxWidth: 420 }}>
          <span>Compare this one with</span>
          <select value={picked} onChange={(event) => void compare(event.target.value)}>
            <option value="">Pick a recording</option>
            {comparable.map((item) => (
              <option key={item.turnId} value={item.turnId}>
                {dateLabel(item.at)}, {item.title}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <p className="lead">This is the only one so far.</p>
      )}
      <div role="status" style={{ marginTop: 18 }}>
        {comparison === "none" ? <p className="lead">These two have nothing measured the same way, so there is nothing fair to compare.</p> : null}
        {comparison === "failed" ? <p className="problem">That did not load. Pick it again.</p> : null}
        {comparison && typeof comparison === "object" ? <Compare comparison={comparison} /> : null}
      </div>
      {piece && turn.media.some((item) => item.kind !== "image") ? (
        <div className="acts">
          <button className="btn quiet" type="button" disabled={reference === "busy" || reference === "set"} onClick={() => void match()}>
            {reference === "set" ? "This is the one to match" : "Make this the one to match"}
          </button>
          <p className="soft small" role="status">
            {reference === "set" ? "I’m checking your other recordings against it. The results show up on each of them." : reference === "failed" ? "That did not save. Try again." : `I’ll check how many notes line up with it in your other recordings of ${piece}.`}
          </p>
        </div>
      ) : null}
    </section>
  );
}
