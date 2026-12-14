"use client";

import { useEffect, useRef, useState } from "react";
import { Clip } from "@/components/Clip";
import { CameraIcon, FilmIcon, PlusIcon, SoundIcon, UploadIcon } from "@/components/icons";
import { Sheet, Switch } from "@/components/Sheet";
import { ACCEPTS, fromFile, LIMITS, LIMITS_TEXT, Refused, type Draft } from "@/lib/client/media-file";
import { usePlayer } from "@/lib/client/player";

/** Ways to show Lilt something other than talking. */
export function AddSheet({ room, original, onOriginal, onCamera, onFiles, onClose }: { room: number; original: boolean; onOriginal: (on: boolean) => void; onCamera: (what: "photo" | "video") => void; onFiles: (drafts: Draft[]) => void; onClose: () => void }) {
  const picker = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");

  function browse(accept: string) {
    picker.current!.accept = accept;
    picker.current!.click();
  }

  async function pick(files: File[]) {
    if (files.length === 0) return;
    if (files.length > room) return setProblem(`That’s more than ${LIMITS.attachments} in one message. Pick ${room} or fewer.`);
    setBusy(true);
    setProblem("");
    const drafts: Draft[] = [];
    try {
      for (const file of files) drafts.push(await fromFile(file));
      onFiles(drafts);
    } catch (error) {
      drafts.forEach((draft) => URL.revokeObjectURL(draft.url));
      setProblem(error instanceof Refused ? error.message : "That file would not open. Try another one.");
      setBusy(false);
    }
  }

  return (
    <Sheet title="Share something" onClose={onClose}>
      <ul className="options share">
        {[
          { icon: <CameraIcon />, name: "Take a photo", note: "Show Lilt what you’re looking at", act: () => onCamera("photo") },
          { icon: <FilmIcon />, name: "Record a video", note: "Show what you’re doing", act: () => onCamera("video") },
          { icon: <SoundIcon />, name: "Upload audio", note: "Music, recordings and sounds", act: () => browse(ACCEPTS.audio) },
          { icon: <UploadIcon />, name: "Upload media", note: "Choose a photo or video", act: () => browse(ACCEPTS.media) },
        ].map(({ icon, name, note, act }) => (
          <li key={name}>
            <button type="button" disabled={busy || room === 0} onClick={act}>
              {icon}
              <span>
                {name}
                <small>{note}</small>
              </span>
            </button>
          </li>
        ))}
        <li>
          <Switch name="Keep original sound" note="For music. Use headphones if something is playing." on={original} onChange={onOriginal} />
        </li>
      </ul>
      <p className="small" role="status">{busy ? "Opening it" : LIMITS_TEXT}</p>
      <input
        ref={picker}
        type="file"
        multiple
        hidden
        onChange={(event) => {
          void pick([...event.target.files!]);
          event.target.value = "";
        }}
      />
      {problem ? <p className="problem" role="alert">{problem}</p> : null}
      <button className="btn quiet" type="button" onClick={onClose}>
        Close
      </button>
    </Sheet>
  );
}

export function TypeBar({ text, onText, onAdd, onSend, onClose }: { text: string; onText: (text: string) => void; onAdd: () => void; onSend: () => void; onClose: () => void }) {
  return (
    <form
      className="typing"
      onSubmit={(event) => {
        event.preventDefault();
        if (text.trim()) onSend();
      }}
      onKeyDown={(event) => event.key === "Escape" && onClose()}
    >
      <div>
        <input aria-label="Type to Lilt" placeholder="Type to Lilt" autoComplete="off" maxLength={4000} autoFocus value={text} onChange={(event) => onText(event.target.value)} />
        <button className="btn">Send</button>
      </div>
      <div className="ways">
        <button type="button" aria-label="Add a video, recording or photo" onClick={onAdd}>
          <PlusIcon /> Add
        </button>
        <button type="button" onClick={onClose}>
          Stop typing
        </button>
      </div>
    </form>
  );
}

type PreviewProps = { text: string; media: Draft[]; onText: (text: string) => void; onRemove: (id: string) => void; onAdd: () => void; onSend: () => void };

/** A look at what is about to be sent. */
export function Preview({ text, media, onText, onRemove, onAdd, onSend }: PreviewProps) {
  const { stop } = usePlayer();
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => title.current?.focus(), []);
  return (
    <div className="ready">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          stop();
          onSend();
        }}
      >
        <h2 ref={title} tabIndex={-1}>
          Ready to send?
        </h2>
        <ul>
          {media.map((item) => (
            <li key={item.id}>
              <Clip media={item} name={item.kind === "image" ? "your photo" : item.kind === "video" ? "your video" : "your recording"} />
              <div className="row">
                <span className="soft small">{item.kind === "image" ? "Photo" : item.kind === "video" ? "Video" : "Recording"}</span>
                <button
                  type="button"
                  onClick={() => {
                    stop();
                    onRemove(item.id);
                  }}
                >
                  Discard
                </button>
              </div>
            </li>
          ))}
        </ul>
        <label className="field">
          <span>Say what it is, if you like</span>
          <textarea value={text} maxLength={4000} rows={2} onChange={(event) => onText(event.target.value)} />
        </label>
        <div className="acts">
          {media.length < LIMITS.attachments ? (
            <button className="btn quiet" type="button" onClick={onAdd}>
              Add another
            </button>
          ) : null}
          <button className="btn">Send</button>
        </div>
      </form>
    </div>
  );
}
