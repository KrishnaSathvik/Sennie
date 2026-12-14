"use client";

import dynamic from "next/dynamic";
import { useState } from "react";
import { Clip } from "@/components/Clip";
import { DownIcon, EditIcon } from "@/components/icons";
import { CorrectSheet, MoreSheet } from "@/components/TurnSheets";
import { nameOf } from "@/lib/activities";
import { usePlayer } from "@/lib/client/player";
import { write } from "@/lib/client/session";
import type { Making } from "@/lib/client/use-made";
import { clock, timeLabel } from "@/lib/client/when";
import type { Activity, Observation, Source, Turn, Written } from "@/lib/types";

// Most talks never need these, so they are fetched when the first one does.
const Made = dynamic(() => import("@/components/made/Made").then((file) => file.Made));
const Waiting = dynamic(() => import("@/components/made/Made").then((file) => file.Waiting));

const LONG = 420;

type Props = { turn: Turn; hidden: boolean; making?: Making; onMake: () => void; onChange: (turn: Turn) => void; onDelete: (id: string) => void };

/** One thing they said or showed, and what Lilt answered. Nothing of a private talk is stored, so there is nothing to change on it. */
export function TurnView({ turn, hidden, making, onMake, onChange, onDelete }: Props) {
  const [shown, setShown] = useState<"heard" | "sources" | null>(null);
  const [correcting, setCorrecting] = useState<Activity | null>(null);
  const [more, setMore] = useState(false);
  const toggle = (panel: "heard" | "sources") => setShown(shown === panel ? null : panel);
  const sound = turn.media.every((item) => item.kind === "audio");

  return (
    <article className="turn" aria-label={`At ${timeLabel(turn.createdAt)}`}>
      <div className="you-said">
        {turn.media.map((item) => (
          <Clip key={item.id} media={item} name={item.kind === "image" ? "the photo you showed" : item.kind === "video" ? "your video" : "your recording"} />
        ))}
        {turn.request ? <p>{turn.request}</p> : null}
        {turn.transcript ? <LongText text={turn.transcript} /> : null}
      </div>
      <div className="lilt-said">
        <Say text={turn.reply} />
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
        <div className="under">
          {turn.heard.length > 0 ? (
            <button type="button" aria-expanded={shown === "heard"} onClick={() => toggle("heard")}>
              {sound ? "What I heard" : "What I noticed"} <DownIcon />
            </button>
          ) : null}
          {turn.sources.length > 0 ? (
            <button type="button" aria-expanded={shown === "sources"} onClick={() => toggle("sources")}>
              Sources <DownIcon />
            </button>
          ) : null}
          {hidden
            ? null
            : turn.activities.map((activity) => (
                <button key={activity.id} className="chip" type="button" data-out={activity.excluded} aria-label={`${chipName(activity)}${activity.excluded ? ", left out of your patterns" : ""}. Correct this`} onClick={() => setCorrecting(activity)}>
                  <span>{chipName(activity)} <EditIcon /></span>
                </button>
              ))}
          {hidden ? null : (
            <button type="button" aria-haspopup="dialog" onClick={() => setMore(true)}>
              More
            </button>
          )}
        </div>
        {shown === "heard" ? <Heard notes={turn.heard} /> : null}
        {shown === "sources" ? <Sources items={turn.sources} fixed={hidden} onChange={(sources) => onChange({ ...turn, sources })} /> : null}
        {turn.crisis ? <Help /> : null}
      </div>
      {correcting ? (
        <CorrectSheet
          activity={correcting}
          onClose={() => setCorrecting(null)}
          onSaved={(saved) => onChange({ ...turn, activities: turn.activities.map((item) => (item.id === saved.id ? saved : item)) })}
        />
      ) : null}
      {more ? <MoreSheet turn={turn} onClose={() => setMore(false)} onChange={onChange} onDelete={onDelete} /> : null}
    </article>
  );
}

/** What is easier to read than to hear: the steps, and numbers that were measured. */
function Beside({ written: { title, items, numbers } }: { written: Written }) {
  return (
    <div className="beside">
      {numbers.length > 0 ? (
        <dl>
          {numbers.map((item) => (
            <div key={item.label}>
              <dt>{item.label}</dt>
              <dd>
                {item.rough ? "About " : ""}
                {item.value}
                {item.before ? <small>{item.before === item.value ? "Same as last time" : `${item.before} last time`}</small> : null}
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

/** Lilt's words as plain text. Only line breaks and web addresses mean anything. */
export function Say({ text }: { text: string }) {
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
          ) : (
            part
          ),
        )}
      </p>
    ));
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


function Help() {
  return (
    <div className="help">
      <b>Talk to a person now</b>
      <div>
        <a className="btn" href="tel:988">
          Call 988
        </a>
        <a className="btn quiet" href="sms:988">
          Text 988
        </a>
      </div>
      <small>
        US and Canada, any time. Elsewhere, find a line at{" "}
        <a href="https://findahelpline.com" target="_blank" rel="noreferrer">
          findahelpline.com
        </a>
        . Hurt or threatened by someone? In the US, call <a href="tel:18007997233">1-800-799-7233</a>. In danger now? Call your local emergency number.
      </small>
    </div>
  );
}
