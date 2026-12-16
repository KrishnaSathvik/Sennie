"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Clip } from "@/components/Clip";
import { CameraIcon, CloseIcon, FilmIcon, MicIcon, PlayIcon, PlusIcon, SendIcon, SoundIcon, StopIcon, UploadIcon, VoiceIcon } from "@/components/icons";
import { Sheet, Switch } from "@/components/Sheet";
import { ACCEPTS, fromFile, LIMITS, Refused, type Draft } from "@/lib/client/media-file";
import { isEmpty, type Unsent } from "@/lib/client/drafts";
import { usePlayer } from "@/lib/client/player";
import { clock } from "@/lib/client/when";
import type { Media } from "@/lib/types";

/** Ways to show Sennie something other than talking. */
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
    <Sheet title="Add to your conversation" onClose={onClose}>
      <ul className="options share">
        {[
          { icon: <CameraIcon />, name: "Take a photo", note: "Show Sennie what’s in front of you", act: () => onCamera("photo") },
          { icon: <FilmIcon />, name: "Record a video", note: `With sound, up to ${LIMITS.videoSeconds / 60} minute`, act: () => onCamera("video") },
          { icon: <SoundIcon />, name: "Upload audio", note: `Up to ${LIMITS.audioSeconds / 60} minutes or ${LIMITS.audioBytes / 1e6} MB`, act: () => browse(ACCEPTS.audio) },
          { icon: <UploadIcon />, name: "Upload a photo or video", note: "Photos up to 10 MB. Videos up to 1 minute or 50 MB", act: () => browse(ACCEPTS.media) },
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
      </ul>
      <div className="extra">
        <Switch name="Original audio" note="For music you record here. Turns off echo removal, so wear headphones if anything is playing." on={original} onChange={onOriginal} />
      </div>
      <p className="small" role="status">{busy ? "Opening it" : room === 0 ? `That’s all ${LIMITS.attachments} for this message.` : `Up to ${LIMITS.attachments} in one message.`}</p>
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
    </Sheet>
  );
}

const KIND = { image: "photo", video: "video", audio: "recording" };
export const nameOfDraft = (item: Media, tries: Unsent["tries"]) => (tries[item.id] ? "your try" : `your ${KIND[item.kind]}`);
export const countOf = (unsent: Unsent) => unsent.media.length + unsent.look.length;

type TrayProps = { unsent: Unsent; onRemove: (id: string) => void; onReplace: (item: Draft) => void };

/** What is put together so far. Each can be looked at, changed or taken out. It never grows taller than one row, so Send stays in reach. */
export function Tray({ unsent, onRemove, onReplace }: TrayProps) {
  const { stop } = usePlayer();
  const [open, setOpen] = useState<string | null>(null);
  const shown = [...unsent.look, ...unsent.media].find((item) => item.id === open);
  const draft = unsent.media.find((item) => item.id === open);
  const close = () => (stop(), setOpen(null));
  if (countOf(unsent) === 0) return null;
  return (
    <>
      <ul className="added" aria-label="Ready to send">
        {[...unsent.look, ...unsent.media].map((item) => {
          const earlier = unsent.look.includes(item);
          const name = nameOfDraft(item, unsent.tries);
          return (
            <li key={item.id} data-kind={item.kind}>
              <button className="peek" type="button" aria-haspopup="dialog" aria-label={`Look at ${name}${earlier ? ", from earlier" : ""}`} onClick={() => setOpen(item.id)}>
                <Thumb item={item} url={"url" in item ? (item.url as string) : null} />
                {earlier ? <small>From earlier</small> : unsent.tries[item.id] ? <small>Your try</small> : null}
              </button>
              <button className="off" type="button" aria-label={`Remove ${name}`} onClick={() => onRemove(item.id)}>
                <CloseIcon />
              </button>
            </li>
          );
        })}
      </ul>
      {shown ? (
        <Sheet title={draft ? `${nameOfDraft(shown, unsent.tries).replace(/^y/, "Y")}, not sent yet` : `${KIND[shown.kind].replace(/^./, (first) => first.toUpperCase())} from earlier`} onClose={close}>
          <div className="look">
            <Clip media={shown} name={nameOfDraft(shown, unsent.tries)} big />
          </div>
          {draft ? null : <p className="soft small">Sennie gets this one again with your next message, and looks at it anew.</p>}
          <div className="answers">
            {draft ? (
              <button className="btn quiet" type="button" onClick={() => (close(), onReplace(draft))}>
                Replace
              </button>
            ) : null}
            <button className="btn quiet" type="button" onClick={() => (close(), onRemove(shown.id))}>
              Remove
            </button>
          </div>
        </Sheet>
      ) : null}
    </>
  );
}

function Thumb({ item, url }: { item: Media; url: string | null }) {
  const { link } = usePlayer();
  const [found, setFound] = useState(url);
  useEffect(() => {
    if (url || item.kind === "audio") return;
    let active = true;
    link(item.id).then((next) => active && setFound(next), () => {});
    return () => void (active = false);
  }, [item, link, url]);
  if (item.kind === "audio") {
    return (
      <span className="length">
        <PlayIcon /> {clock(item.seconds)}
      </span>
    );
  }
  if (!found) return <span className="length">{KIND[item.kind]}</span>;
  return item.kind === "image" ? <img src={found} alt="" /> : <video src={`${found}#t=0.1`} preload="metadata" muted playsInline />;
}

type ChatBarProps = TrayProps & {
  /** Why it cannot go right now, in words. Null when it can, or when there is nothing to send. */
  blocked: string | null;
  recording: { level: React.RefObject<() => number>; note: string | null; timer: React.ReactNode } | null;
  micOff: boolean;
  voiceOff: boolean;
  focus: number;
  onText: (text: string) => void;
  onAdd: () => void;
  onMic: () => void;
  onVoice: () => void;
  /** Only while Sennie is at work on a reply. */
  onStop?: () => void;
  onDiscard: () => void;
  onSend: () => void;
};

/** Always there with the messages: what is being put together, whatever Sennie is doing meanwhile. */
export function ChatBar({ unsent, blocked, recording, micOff, voiceOff, focus, onText, onRemove, onReplace, onAdd, onMic, onVoice, onStop, onDiscard, onSend }: ChatBarProps) {
  const words = useRef<HTMLTextAreaElement>(null);
  const { text } = unsent;
  const staged = !isEmpty(unsent);
  const ready = blocked === null && (text.trim() !== "" || unsent.media.length > 0);

  useLayoutEffect(() => {
    const box = words.current;
    if (!box) return;
    box.style.height = "0";
    box.style.height = `${box.scrollHeight}px`;
  }, [text, recording]);

  useEffect(() => {
    if (focus > 0) words.current?.focus({ preventScroll: true });
  }, [focus]);

  function keys(event: React.KeyboardEvent) {
    // On a touch keyboard Enter is the only way to a new line. With real keys that is Shift and Enter.
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing || matchMedia("(pointer: coarse)").matches) return;
    event.preventDefault();
    if (ready) onSend();
  }

  return (
    <form
      className="typing"
      onSubmit={(event) => {
        event.preventDefault();
        if (ready) onSend();
      }}
    >
      <div className="box">
        <Tray unsent={unsent} onRemove={onRemove} onReplace={onReplace} />
        {recording ? (
          <div className="rec">
            <button type="button" onClick={onDiscard}>
              Discard
            </button>
            <Level level={recording.level} />
            {recording.timer}
            <button className="send" type="button" aria-label="Stop recording" onClick={onMic}>
              <StopIcon />
            </button>
            <p role="status">{recording.note ?? "Recording. You can listen to it before you send it."}</p>
          </div>
        ) : (
          <>
            <textarea ref={words} rows={1} aria-label="Type to Sennie" placeholder="Type to Sennie" autoComplete="off" maxLength={4000} value={text} onChange={(event) => onText(event.target.value)} onKeyDown={keys} />
            <div className="tools">
              <button type="button" aria-label="Add" title="Add a photo, video or recording" onClick={onAdd}>
                <PlusIcon />
              </button>
              <p role="status">{blocked ?? ""}</p>
              <button type="button" aria-label="Record" title="Record audio to send" disabled={micOff} onClick={onMic}>
                <MicIcon />
              </button>
              {onStop ? null : (
                <button className={staged ? undefined : "send"} type="button" aria-label="Talk with Sennie" title="Talk with Sennie" disabled={voiceOff} onClick={onVoice}>
                  <VoiceIcon />
                </button>
              )}
              {onStop ? (
                <button key="stop" className="send" type="button" aria-label="Stop" title="Stop this reply" onClick={onStop}>
                  <StopIcon />
                </button>
              ) : staged ? (
                <button key="send" className="send" type="submit" aria-label="Send" disabled={!ready}>
                  <SendIcon />
                </button>
              ) : null}
            </div>
          </>
        )}
      </div>
    </form>
  );
}

/** How loud it is right now, so that it is clear the microphone hears something. */
function Level({ level }: { level: React.RefObject<() => number> }) {
  const bar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const steps = Array<number>(28).fill(0);
    const timer = window.setInterval(() => {
      steps.push(level.current());
      steps.shift();
      [...(bar.current?.children ?? [])].forEach((item, index) => ((item as HTMLElement).style.height = `${Math.round(10 + steps[index] * 90)}%`));
    }, 90);
    return () => window.clearInterval(timer);
  }, [level]);
  return (
    <div className="bars" ref={bar} aria-hidden="true">
      {Array.from({ length: 28 }, (_, index) => (
        <i className="on" key={index} />
      ))}
    </div>
  );
}
