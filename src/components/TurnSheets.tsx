"use client";

import Link from "next/link";
import { useState } from "react";
import { Sheet, Switch } from "@/components/Sheet";
import { ACTIVITY_KINDS, ACTIVITY_LABELS, nameOf, type ActivityKind } from "@/lib/activities";
import { usePlayer } from "@/lib/client/player";
import { announceChange, write } from "@/lib/client/session";
import { clock } from "@/lib/client/when";
import type { Activity, Media, Moment, Turn } from "@/lib/types";

const FAILED = "That did not save. Try again.";

/** Sennie works out what a recording is about. This puts it right. */
export function CorrectSheet({ activity, onClose, onSaved }: { activity: Activity; onClose: () => void; onSaved: (activity: Activity) => void }) {
  const [kind, setKind] = useState<ActivityKind>(activity.kind);
  const [label, setLabel] = useState(activity.label ?? "");
  const [target, setTarget] = useState(activity.target ?? "");
  const [project, setProject] = useState(activity.project ?? "");
  const [excluded, setExcluded] = useState(activity.excluded);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");

  async function save(event: React.FormEvent) {
    event.preventDefault();
    // Only what changed, because correcting a name measures the recording again.
    const change = {
      ...(kind !== activity.kind && { kind }),
      ...((kind !== activity.kind ? label.trim() : (label.trim() || null) !== activity.label) && { label: label.trim() || null }),
      ...((target.trim() || null) !== activity.target && { target: target.trim() || null }),
      ...((project.trim() || null) !== activity.project && { project: project.trim() || null }),
      ...(excluded !== activity.excluded && { excluded }),
    };
    if (Object.keys(change).length === 0) return onClose();
    setBusy(true);
    setProblem("");
    try {
      onSaved(await write<Activity>("PATCH", `activities/${activity.id}`, change));
      onClose();
    } catch {
      setProblem(FAILED);
      setBusy(false);
    }
  }

  return (
    <Sheet title="What was this?" onClose={onClose}>
      <form onSubmit={save}>
        <p>I filed this as {nameOf(activity).toLowerCase()}. Change it if I got it wrong.</p>
        <label className="field">
          <span>Kind</span>
          <select value={kind} onChange={(event) => {
              setKind(event.target.value as ActivityKind);
              setLabel("");
            }}>
            {ACTIVITY_KINDS.map((item) => (
              <option key={item} value={item}>
                {ACTIVITY_LABELS[item]}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Your own name for it, if none of these fit</span>
          <input value={label} maxLength={40} onChange={(event) => setLabel(event.target.value)} />
        </label>
        <label className="field">
          <span>Piece, song or exercise</span>
          <input value={target} maxLength={120} onChange={(event) => setTarget(event.target.value)} />
        </label>
        <label className="field">
          <span>Project</span>
          <input value={project} maxLength={120} onChange={(event) => setProject(event.target.value)} />
        </label>
        <Switch name="Leave out of my Patterns" on={excluded} onChange={setExcluded} />
        {problem ? <p className="problem" role="alert">{problem}</p> : null}
        <button className="btn" disabled={busy}>
          Save
        </button>
      </form>
    </Sheet>
  );
}

type MoreProps = { turn: Turn; from: HTMLElement | null; onClose: () => void; onChange: (turn: Turn) => void; onDelete: (id: string) => void };

export function MoreSheet({ turn, from, onClose, onChange, onDelete }: MoreProps) {
  const [step, setStep] = useState<"list" | "moment" | "delete">("list");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const clip = turn.media.find((item) => item.kind !== "image");

  async function rate(helpful: boolean) {
    setProblem("");
    onChange({ ...turn, helpful });
    try {
      await write("POST", `turns/${turn.id}/feedback`, { helpful });
    } catch {
      onChange(turn);
      setProblem(FAILED);
    }
  }

  async function remove() {
    setBusy(true);
    setProblem("");
    try {
      await write("DELETE", `turns/${turn.id}`);
      announceChange();
      onDelete(turn.id);
    } catch {
      setProblem("That did not go through. Try again.");
      setBusy(false);
    }
  }

  if (step === "moment" && clip) return <MomentSheet turnId={turn.id} media={clip} onClose={onClose} />;
  if (step === "delete") {
    return (
      <Sheet key="delete" title="Delete this message?" onClose={onClose}>
        <p>What you sent, Sennie’s reply, and everything made from them are removed. This can’t be undone.</p>
        {problem ? <p className="problem" role="alert">{problem}</p> : null}
        <div className="answers">
          <button className="btn" type="button" disabled={busy} onClick={() => void remove()}>
            Delete it
          </button>
          <button className="btn quiet" type="button" onClick={onClose}>
            Keep it
          </button>
        </div>
      </Sheet>
    );
  }
  return (
    <Sheet key="list" title="Message options" from={from} onClose={onClose}>
      <div className="yesno" role="group" aria-label="Was this helpful?">
        <b>Was this helpful?</b>
        <div>
          <button type="button" aria-pressed={turn.helpful === true} onClick={() => void rate(true)}>
            Yes
          </button>
          <button type="button" aria-pressed={turn.helpful === false} onClick={() => void rate(false)}>
            No
          </button>
        </div>
      </div>
      {problem ? <p className="problem" role="alert">{problem}</p> : null}
      <ul className="options">
        {clip ? (
          <li>
            <button type="button" onClick={() => setStep("moment")}>
              Save this moment
            </button>
          </li>
        ) : null}
        {turn.media.length > 0 ? (
          <li>
            <Link href={`/recordings/${turn.id}`}>Open the recording</Link>
          </li>
        ) : null}
        <li>
          <button type="button" onClick={() => setStep("delete")}>
            Delete this message
          </button>
        </li>
      </ul>
    </Sheet>
  );
}

/** Starts where the recording is playing now, or was asked to start. */
export function MomentSheet({ turnId, media, start, onClose, onSaved }: { turnId: string; media: Media; start?: number; onClose: () => void; onSaved?: (moment: Moment) => void }) {
  const { playing, play } = usePlayer();
  const [at, setAt] = useState(() => start ?? (playing?.mediaId === media.id ? playing.elapsed : 0));
  const [note, setNote] = useState("");
  const [state, setState] = useState<"open" | "busy" | "saved">("open");
  const [problem, setProblem] = useState("");

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setState("busy");
    setProblem("");
    try {
      const moment = await write<Moment>("POST", "moments", { turnId, mediaId: media.id, startMs: Math.round(at * 1000), note: note.trim() });
      onSaved?.(moment);
      setState("saved");
    } catch {
      setProblem(FAILED);
      setState("open");
    }
  }

  if (state === "saved") {
    return (
      <Sheet key="saved" title="Saved" onClose={onClose}>
        <p role="status">You’ll find this moment on the recording and in your Patterns.</p>
        <button className="btn" type="button" onClick={onClose}>
          Done
        </button>
      </Sheet>
    );
  }
  return (
    <Sheet key="moment" title="Save this moment" onClose={onClose}>
      <form onSubmit={save}>
        <label className="field">
          <span>Starts at {clock(at)}</span>
          <input type="range" min={0} max={Math.max(0, media.seconds - 0.5)} step={0.5} value={at} aria-valuetext={clock(at)} onChange={(event) => setAt(Number(event.target.value))} />
        </label>
        <button className="link" type="button" onClick={() => play(media.id, at)}>
          Play from here
        </button>
        <label className="field">
          <span>A note, if you like</span>
          <input value={note} maxLength={300} onChange={(event) => setNote(event.target.value)} />
        </label>
        {problem ? <p className="problem" role="alert">{problem}</p> : null}
        <button className="btn" disabled={state === "busy"}>
          Save
        </button>
      </form>
    </Sheet>
  );
}
