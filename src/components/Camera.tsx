"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { TurnIcon } from "@/components/icons";
import { fromFile, LIMITS, type Draft } from "@/lib/client/media-file";
import { consent } from "@/lib/client/session";
import { film, release, soundWanted, type Recording } from "@/lib/client/voice";
import { clock } from "@/lib/client/when";

/** Takes a photo or records a video. Nothing is kept until it is taken or stopped. */
export function Camera({ photo, original, onDone, onClose }: { photo: boolean; original: boolean; onDone: (draft: Draft) => void; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const view = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const recording = useRef<Recording | null>(null);
  const [facing, setFacing] = useState<"user" | "environment">(photo ? "environment" : "user");
  const [state, setState] = useState<"opening" | "ready" | "recording" | "off">("opening");
  const [note, setNote] = useState<string | null>(null);
  const [seconds, setSeconds] = useState(0);

  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);

  useEffect(() => {
    let active = true;
    setState("opening");
    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: facing, width: { ideal: photo ? 1920 : 1280 }, height: { ideal: photo ? 1080 : 720 } }, audio: photo ? false : soundWanted(original) })
      .then((opened) => {
        if (!active) return release(opened);
        stream.current = opened;
        view.current!.srcObject = opened;
        consent("camera", true);
      })
      .catch((error) => {
        console.error("camera", error);
        if (active) setState("off");
      });
    return () => {
      active = false;
      recording.current?.cancel();
      recording.current = null;
      if (stream.current) release(stream.current);
      stream.current = null;
    };
  }, [facing, original, photo]);

  const stop = useCallback(async () => {
    const running = recording.current;
    if (!running) return;
    recording.current = null;
    const clip = await running.stop();
    onDone({ id: crypto.randomUUID(), kind: "video", type: clip.blob.type, seconds: clip.seconds, peaks: clip.peaks, blob: clip.blob, url: URL.createObjectURL(clip.blob), originalSound: original });
  }, [onDone, original]);

  async function take() {
    const seen = view.current!;
    const picture = document.createElement("canvas");
    picture.width = seen.videoWidth;
    picture.height = seen.videoHeight;
    picture.getContext("2d")!.drawImage(seen, 0, 0);
    const blob = await new Promise<Blob | null>((resolve) => picture.toBlob(resolve, "image/jpeg", 0.9));
    if (blob) onDone(await fromFile(new File([blob], "photo.jpg", { type: "image/jpeg" })));
    else setNote("That did not work. Try once more.");
  }

  /** Only now is there something to take. Right after opening, a camera has no picture yet. */
  function seeing() {
    if (stream.current && view.current?.srcObject === stream.current && view.current.videoWidth > 0) setState((now) => (now === "opening" ? "ready" : now));
  }

  async function start() {
    const filmed = stream.current!;
    const running = await film(filmed, original, () => void stop());
    if (stream.current !== filmed) return running.cancel(); // Closed or turned around meanwhile.
    recording.current = running;
    setNote(running.note);
    setSeconds(0);
    setState("recording");
  }

  useEffect(() => {
    if (state !== "recording") return;
    const started = performance.now();
    const timer = window.setInterval(() => {
      const passed = (performance.now() - started) / 1000;
      setSeconds(passed);
      if (passed >= LIMITS.videoSeconds) void stop();
    }, 250);
    return () => window.clearInterval(timer);
  }, [state, stop]);

  return (
    <dialog
      className="camera"
      ref={dialog}
      aria-label={photo ? "Take a photo" : "Record a video"}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <video ref={view} autoPlay muted playsInline onLoadedData={seeing} onPlaying={seeing} onResize={seeing} data-mirror={facing === "user"} aria-label="What the camera sees" />
      <div className="said">
        {state === "recording" ? <p className="time" role="timer">{clock(seconds)}</p> : null}
        {state === "opening" ? <p role="status">Opening the camera</p> : null}
        {state === "ready" ? <p>{photo ? "" : "Up to a minute. "}If someone else is in it, ask them first.</p> : null}
        {state === "off" ? <p role="alert">{photo ? "The camera is off. Allow it" : "The camera or microphone is off. Allow both"} in your browser’s settings, then open this again.</p> : null}
        {note ? <p className="small">{note}</p> : null}
      </div>
      <div className="bar">
        <button type="button" onClick={onClose}>
          {state === "recording" ? "Discard" : "Close"}
        </button>
        <button
          className="shoot"
          type="button"
          aria-pressed={photo ? undefined : state === "recording"}
          aria-label={photo ? "Take the photo" : state === "recording" ? "Stop recording" : "Start recording"}
          disabled={state !== "ready" && state !== "recording"}
          onClick={() => void (photo ? take() : state === "recording" ? stop() : start())}
        />
        {state === "recording" ? (
          <span />
        ) : (
          <button type="button" aria-label={facing === "user" ? "Use the back camera" : "Use the front camera"} onClick={() => setFacing(facing === "user" ? "environment" : "user")}>
            <TurnIcon />
          </button>
        )}
      </div>
    </dialog>
  );
}
