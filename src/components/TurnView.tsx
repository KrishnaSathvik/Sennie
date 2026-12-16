"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { Fragment, useLayoutEffect, useRef, useState } from "react";
import { Clip } from "@/components/Clip";
import { Help } from "@/components/Help";
import { CloseIcon, DownIcon, EditIcon, SpeakIcon, StopIcon } from "@/components/icons";
import { CorrectSheet, DeleteSheet } from "@/components/TurnSheets";
import { Units } from "@/components/Units";
import { nameOf } from "@/lib/activities";
import type { Pace } from "@/lib/client/pace";
import { usePlayer } from "@/lib/client/player";
import { write } from "@/lib/client/session";
import type { Saying } from "@/lib/client/spoken";
import type { Making } from "@/lib/client/use-made";
import { clock, timeLabel } from "@/lib/client/when";
import type { Activity, Media, Observation, Source, Turn, Written } from "@/lib/types";

// Most talks never need these, so they are fetched when the first one does.
const Made = dynamic(() => import("@/components/made/Made").then((file) => file.Made));
const Waiting = dynamic(() => import("@/components/made/Made").then((file) => file.Waiting));

const LONG = 420;
const NAMES = { image: "photo", video: "video", audio: "recording" };

type Props = { turn: Turn; hidden: boolean; making?: Making; /** What Sennie looked at again for this reply, and when it was first shared. */ looked: { item: Media; at: string }[]; listen: React.ReactNode; /** Its words are still coming in. */ pace?: Pace; onCame?: () => void; onAgain: (item: Media) => void; onMake: () => void; onChange: (turn: Turn) => void; onDelete: (id: string) => void };

/** One thing they said or showed, and what Sennie answered. Nothing of a private talk is stored, so there is nothing to change on it. */
export function TurnView({ turn, hidden, making, looked, listen, pace, onCame, onAgain, onMake, onChange, onDelete }: Props) {
  const [shown, setShown] = useState<"heard" | "sources" | null>(null);
  const [correcting, setCorrecting] = useState<Activity | null>(null);
  const [touched, setTouched] = useState(false);
  const [removing, setRemoving] = useState(false);
  const toggle = (panel: "heard" | "sources") => setShown(shown === panel ? null : panel);
  const sound = turn.media.every((item) => item.kind === "audio");

  return (
    <article className="turn" aria-label={`At ${timeLabel(turn.createdAt)}`}>
      <div className="you-said" data-touched={touched} onClick={hidden ? undefined : () => setTouched(!touched)}>
        {hidden ? null : (
          <button className="remove" type="button" aria-haspopup="dialog" aria-label={`Delete this message from ${timeLabel(turn.createdAt)}`} onClick={(event) => (event.stopPropagation(), setRemoving(true))}>
            <CloseIcon />
          </button>
        )}
        {turn.media.map((item) => (
          <div key={item.id}>
            <Clip media={item} name={item.kind === "image" ? "the photo you showed" : item.kind === "video" ? "your video" : "your recording"} />
            <button className="again" type="button" aria-label={`Ask about this ${NAMES[item.kind]} again`} onClick={() => onAgain(item)}>
              Ask about this
            </button>
          </div>
        ))}
        {looked.map(({ item, at }) => (
          <p className="soft small" key={item.id}>
            With your {NAMES[item.kind]} from {timeLabel(at)}, for Sennie to {item.kind === "audio" ? "hear" : "look at"} again
          </p>
        ))}
        {turn.request ? <p>{turn.request}</p> : null}
        {turn.transcript ? <LongText text={turn.transcript} /> : null}
      </div>
      <div className="lilt-said">
        {pace ? <Arriving text={turn.reply} pace={pace} onCame={onCame} /> : <Say text={turn.reply} />}
        {turn.written ? <Beside written={turn.written} /> : null}
        {turn.made.map((item) => (
          <Made key={item.id} item={item} />
        ))}
        {turn.making ? <Waiting state={making} onMake={onMake} /> : null}
        {turn.adjusted && !turn.made.some((item) => item.id === turn.adjusted!.id) ? (
          <button className="link" type="button" onClick={() => document.getElementById(`made-${turn.adjusted!.id}`)?.scrollIntoView({ block: "center", behavior: "smooth" })}>
            Show what changed
          </button>
        ) : null}
        <div className="under" data-new={!!pace}>
          {listen}
          {turn.heard.length > 0 ? (
            <button type="button" aria-expanded={shown === "heard"} onClick={() => toggle("heard")}>
              {sound ? "What I heard" : "What I noticed"} <DownIcon />
            </button>
          ) : null}
          {turn.sources.length > 0 ? (
            <button type="button" aria-expanded={shown === "sources"} onClick={() => toggle("sources")}>
              What I looked at <DownIcon />
            </button>
          ) : null}
          {hidden || turn.danger // Such a talk is never counted, so there is nothing to correct.
            ? null
            : turn.activities.map((activity) => (
                <button key={activity.id} className="chip" type="button" data-out={activity.excluded} aria-label={`${chipName(activity)}${activity.excluded ? ", left out of your Patterns" : ""}. Correct this`} onClick={() => setCorrecting(activity)}>
                  <span>{chipName(activity)} <EditIcon /></span>
                </button>
              ))}
          {hidden || turn.media.length === 0 ? null : <Link href={`/recordings/${turn.id}`}>Open the {NAMES[turn.media[0].kind]}</Link>}
        </div>
        {shown === "heard" ? <Heard notes={turn.heard} /> : null}
        {shown === "sources" ? <Sources items={turn.sources} fixed={hidden} onChange={(sources) => onChange({ ...turn, sources })} /> : null}
        {turn.danger ? <Help danger={turn.danger} country={turn.country} /> : null}
      </div>
      {correcting ? (
        <CorrectSheet
          activity={correcting}
          onClose={() => setCorrecting(null)}
          onSaved={(saved) => onChange({ ...turn, activities: turn.activities.map((item) => (item.id === saved.id ? saved : item)) })}
        />
      ) : null}
      {removing ? <DeleteSheet turnId={turn.id} onClose={() => setRemoving(false)} onDeleted={() => onDelete(turn.id)} /> : null}
    </article>
  );
}

/** Has one reply read out, or stops it. */
export function Listen({ turn, saying, disabled, onSay, onStop }: { turn: Turn; saying: Saying | null; disabled: boolean; onSay: () => void; onStop: () => void }) {
  const mine = saying?.turnId === turn.id ? saying.stage : null;
  const on = mine === "getting" || mine === "speaking";
  return (
    <>
      <button className="listen" type="button" disabled={disabled} aria-label={on ? "Stop reading this reply" : "Read this reply aloud"} onClick={on ? onStop : onSay}>
        {on ? <StopIcon /> : <SpeakIcon />} {mine === "getting" ? "Getting the voice" : on ? "Stop" : "Listen"}
      </button>
      {mine === "limit" || mine === "failed" ? (
        <span className="soft small" role="status">
          {mine === "limit" ? "Today’s limit for speaking is reached." : "That could not be read aloud. Try again."}
        </span>
      ) : null}
    </>
  );
}

/** What is easier to read than to hear: the steps, and numbers that were measured. */
export function Beside({ written: { title, items, numbers } }: { written: Written }) {
  return (
    <div className="beside">
      {numbers.length > 0 ? (
        <dl>
          {numbers.map((item) => (
            <div key={item.label}>
              <dt>{item.label}</dt>
              <dd>
                {item.rough ? "About " : ""}
                <Units text={item.value} />
                {item.before ? <small>{item.before === item.value ? "Same as last time" : <Units text={`${item.before} last time`} />}</small> : null}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
      {items.length > 0 ? (
        <>
          {title ? <b>{title}</b> : null}
          <ul>
            {items.map((item, index) => (
              <li key={index}>{item}</li>
            ))}
          </ul>
        </>
      ) : null}
    </div>
  );
}

const chipName = (activity: Activity) => activity.target ?? activity.project ?? nameOf(activity);

function LongText({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  if (text.length <= LONG || open) return <p>{text}</p>;
  return (
    <p>
      {text.slice(0, text.lastIndexOf(" ", LONG))}…{" "}
      <button className="link" type="button" onClick={() => setOpen(true)}>
        Show all
      </button>
    </p>
  );
}

const ADDRESS = /(https?:\/\/[^\s<>"]+[^\s<>".,;:!?)\]}'’”])/g;

/** Sennie's words as plain text. Only line breaks and web addresses mean anything. */
export function Say({ text, apart }: { text: string; /** Each word in an element of its own. */ apart?: boolean }) {
  return text
    .split(/\n+/)
    .filter((line) => line.trim())
    .map((line, index) => (
      <p className="say" key={index}>
        {line.split(ADDRESS).map((part, at) =>
          at % 2 === 1 ? (
            <a key={at} href={part} target="_blank" rel="noreferrer">
              {part.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "")}
            </a>
          ) : apart ? (
            part.split(/(\s+)/).map((word, i) => (i % 2 === 1 || !word ? <Fragment key={i}>{word}</Fragment> : <span key={i}>{word}</span>))
          ) : (
            part
          ),
        )}
      </p>
    ));
}

const FADE = 260;

/** The same words while they come in. All of them are in their place from the start and only fade in, so nothing moves. Taken off the page, it stops at once. */
export function Arriving({ text, pace, onCame }: { text: string; pace: Pace; /** Every word is there. */ onCame?: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const begun = useRef(new WeakSet<Element>());
  const came = useRef(onCame);
  useLayoutEffect(() => {
    came.current = onCame;
  });
  useLayoutEffect(() => {
    const words = [...box.current!.querySelectorAll(".say > *")];
    const now = performance.now();
    const starts = pace.upTo(words.length, now);
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    words.forEach((word, i) => {
      if (still || begun.current.has(word) || starts[i] + FADE <= now) return;
      begun.current.add(word);
      word.animate({ opacity: [0, 1] }, { duration: FADE, delay: starts[i] - now, easing: "ease-out", fill: "backwards" });
    });
    const timer = window.setTimeout(() => came.current?.(), Math.max(0, (starts.at(-1) ?? now) - now) + FADE);
    return () => window.clearTimeout(timer);
  }, [pace, text]);
  return (
    <div ref={box}>
      <Say text={text} apart />
    </div>
  );
}

export function Heard({ notes }: { notes: Observation[] }) {
  const { play } = usePlayer();
  return (
    <ul className="heard">
      {notes.map((note, index) => {
        const { mediaId, startMs } = note;
        return (
          <li key={index}>
            {mediaId && startMs !== null ? (
              <button type="button" aria-label={`Play from ${clock(startMs / 1000)}`} onClick={() => play(mediaId, startMs / 1000)}>
                {clock(startMs / 1000)}
              </button>
            ) : null}
            <span>
              {note.text}
              {note.uncertainty ? <em>{note.uncertainty}</em> : null}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

export function Sources({ items, fixed, onChange }: { items: Source[]; fixed?: boolean; onChange: (items: Source[]) => void }) {
  const [problem, setProblem] = useState(false);
  async function save(source: Source) {
    const set = (saved: boolean) => onChange(items.map((item) => (item.id === source.id ? { ...item, saved } : item)));
    setProblem(false);
    set(!source.saved);
    try {
      await write("PATCH", `sources/${source.id}`, { saved: !source.saved });
    } catch {
      set(source.saved);
      setProblem(true);
    }
  }
  return (
    <>
      <ul className="sources">
        {items.map((source) => (
          <li key={source.id}>
            <span>
              {/^https?:\/\//.test(source.url) ? (
                <a href={source.url} target="_blank" rel="noreferrer">
                  {source.title}
                </a>
              ) : (
                source.title
              )}
              <small>{source.publisher}</small>
            </span>
            {fixed ? null : (
              <button type="button" aria-pressed={source.saved} aria-label={`${source.saved ? "Saved" : "Save"}: ${source.title}`} onClick={() => void save(source)}>
                {source.saved ? "Saved" : "Save"}
              </button>
            )}
          </li>
        ))}
      </ul>
      {problem ? <p className="problem small" role="alert">That did not save. Try again.</p> : null}
    </>
  );
}
