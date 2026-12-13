"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { announceChange, api, ensureAccount } from "@/lib/client/session";
import { record, Speaker, wakeAudio, type Clip, type Recording } from "@/lib/client/voice";
import type { Turn, TurnEvent, VoiceId } from "@/lib/types";

export type TalkState = "idle" | "permission" | "denied" | "listening" | "thinking" | "replying" | "limit" | "offline" | "failed" | "slow";

const LONGEST = 5 * 60 * 1000;
const SHORTEST = 0.6;
const UPLOAD_PATIENCE = 60_000;
// Twenty seconds, plus a little for each second of clip: five minutes takes Astra about seventeen.
const replyPatience = (seconds: number) => 20_000 + seconds * 50;
const SECOND_WIND = 8_000;

type Pending = Clip & { id: string; conversationId: string };

async function micAllowed(): Promise<boolean> {
  try {
    const status = await navigator.permissions.query({ name: "microphone" as PermissionName });
    return status.state === "granted";
  } catch {
    return false;
  }
}

/** Everything that happens between tapping the mic and Lilt going quiet again. */
export function useTalk(options: { initial: TalkState; voice: VoiceId; conversationId: () => string; onSaved: (turn: Turn) => void }) {
  const [state, setState] = useState<TalkState>(options.initial);
  const level = useRef<() => number>(() => 0);
  const latest = useRef(options);
  useEffect(() => {
    latest.current = options;
  });

  const recording = useRef<Recording | null>(null);
  const speaker = useRef<Speaker | null>(null);
  const request = useRef<AbortController | null>(null);
  const pending = useRef<Pending | null>(null);
  const cap = useRef(0);
  // Every tap starts a new round. Anything still arriving from an older round is ignored.
  const round = useRef(0);

  const quiet = useCallback(() => {
    round.current++;
    window.clearTimeout(cap.current);
    recording.current?.cancel();
    recording.current = null;
    speaker.current?.stop();
    speaker.current = null;
    level.current = () => 0;
  }, []);

  const send = useCallback(async () => {
    const clip = pending.current;
    if (!clip) return setState("idle");
    quiet();
    const mine = round.current;
    const current = () => mine === round.current;
    if (!navigator.onLine) return setState("offline");
    setState("thinking");

    const controller = new AbortController();
    request.current = controller;
    const voice = (speaker.current = new Speaker(await wakeAudio()));
    let spoke = false;
    let timer = 0;
    let nudge = 0;
    const patience = (ms: number) => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => controller.abort("slow"), ms);
    };
    patience(UPLOAD_PATIENCE);

    try {
      await ensureAccount();
      const form = new FormData();
      form.set("clip", clip.blob);
      form.set("id", clip.id);
      form.set("conversation", clip.conversationId);
      form.set("seconds", clip.seconds.toFixed(1));
      form.set("zone", Intl.DateTimeFormat().resolvedOptions().timeZone);
      const response = await api("turn", { method: "POST", body: form, signal: controller.signal });
      if (response.status === 429) {
        pending.current = null;
        if (current()) setState("limit");
        return;
      }
      if (!response.ok) throw new Error(`turn ${response.status}`);

      let playing: Promise<void> = Promise.resolve();
      for await (const event of lines(response)) {
        if (event.type === "heard") {
          patience(replyPatience(clip.seconds));
          nudge = window.setTimeout(async () => {
            const line = await fetch(`/voice/wait-${latest.current.voice}.mp3`);
            if (line.ok && !spoke && current()) void voice.play(await line.arrayBuffer());
          }, SECOND_WIND);
        } else if (event.type === "voice") {
          spoke = true;
          window.clearTimeout(timer);
          window.clearTimeout(nudge);
          const bytes = Uint8Array.from(atob(event.audio), (char) => char.charCodeAt(0));
          playing = voice.play(bytes.buffer, () => {
            if (!current()) return;
            level.current = voice.level;
            setState("replying");
          });
          playing.catch(() => {});
        } else if (event.type === "voice-end") {
          playing.catch(() => {}).then(() => {
            if (!current()) return;
            level.current = () => 0;
            setState("idle");
          });
        } else if (event.type === "saved") {
          // Saved even if they have already interrupted and moved on.
          if (pending.current?.id === clip.id) pending.current = null;
          latest.current.onSaved(event.turn);
          announceChange();
        } else {
          throw new Error(event.code);
        }
      }
      if (!spoke) throw new Error("no reply");
      await playing;
    } catch (error) {
      if (!current()) return;
      voice.stop();
      level.current = () => 0;
      if (controller.signal.aborted) setState("slow");
      else if (!navigator.onLine) setState("offline");
      else {
        console.error("talk", error);
        setState("failed");
      }
    } finally {
      window.clearTimeout(timer);
      window.clearTimeout(nudge);
    }
  }, [quiet]);

  const finish = useCallback(async () => {
    const active = recording.current;
    if (!active) return;
    recording.current = null;
    window.clearTimeout(cap.current);
    navigator.vibrate?.(15);
    setState("thinking");
    const mine = round.current;
    const clip = await active.stop();
    if (mine !== round.current) return;
    if (clip.seconds < SHORTEST) {
      level.current = () => 0;
      return setState("idle");
    }
    pending.current = { ...clip, id: crypto.randomUUID(), conversationId: latest.current.conversationId() };
    await send();
  }, [send]);

  const listen = useCallback(async () => {
    quiet();
    const mine = round.current;
    pending.current = null;
    try {
      const active = await record();
      if (mine !== round.current) return active.cancel();
      recording.current = active;
      level.current = active.level;
      navigator.vibrate?.(15);
      setState("listening");
      cap.current = window.setTimeout(() => void finish(), LONGEST);
    } catch (error) {
      console.error("mic", error);
      if (mine === round.current) setState("denied");
    }
  }, [finish, quiet]);

  const tap = useCallback(async () => {
    if (state === "listening") return finish();
    if (state === "thinking" || state === "limit" || state === "permission") return;
    void wakeAudio(); // Inside the tap, or phones refuse to play the reply.
    if ((state === "failed" || state === "slow" || state === "offline") && pending.current) return send();
    if (state === "replying" || (await micAllowed())) return listen();
    setState("permission");
  }, [finish, listen, send, state]);

  const reset = useCallback(
    (next: TalkState = "idle") => {
      quiet();
      pending.current = null;
      setState(next);
    },
    [quiet],
  );

  // The clip waits for the connection, then sends itself.
  useEffect(() => {
    if (state !== "offline") return;
    const retry = () => void send();
    window.addEventListener("online", retry);
    return () => window.removeEventListener("online", retry);
  }, [send, state]);

  useEffect(
    () => () => {
      quiet();
      request.current?.abort("left");
    },
    [quiet],
  );

  return { state, level, tap, listen, reset };
}

async function* lines(response: Response): AsyncGenerator<TurnEvent> {
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    const parts = (buffer + value).split("\n");
    buffer = parts.pop()!;
    for (const part of parts) yield JSON.parse(part);
  }
}
