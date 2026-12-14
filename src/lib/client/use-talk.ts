"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { LIMITS, type Draft } from "@/lib/client/media-file";
import { announceChange, api, ensureAccount, write } from "@/lib/client/session";
import { Delivery, NotTaken } from "@/lib/client/upload";
import { silence } from "@/lib/client/one-sound";
import { record, Speaker, wakeAudio, wordTimes, type Recording } from "@/lib/client/voice";
import type { Danger } from "@/lib/help";
import type { Turn, TurnEvent, TurnRequest, VoiceId } from "@/lib/types";

export type TalkState = "idle" | "permission" | "denied" | "listening" | "thinking" | "replying" | "limit" | "offline" | "failed" | "slow" | "refused";

/** What is happening while someone waits. */
export type Stage = { name: "uploading"; share: number } | { name: "reading" | "listening" | "looking" | "heard" | "noticed" | Exclude<Extract<TurnEvent, { type: "stage" }>["stage"], "understanding"> };

/** A caption word and when it is spoken, on the speaker's clock. Infinity until its piece of sound begins. */
export type Word = { text: string; at: number };

/** "spoken" is a plain recording from the mic, sent the moment it stops. */
export type Message = { text: string; media: Draft[]; spoken?: boolean; /** The recording is a try at this. */ practice?: string };

const SHORTEST = 0.6;
const UPLOAD_PATIENCE = 60_000;
// Thirty seconds, plus a little for each second sent. Every sign of life starts it again.
const replyPatience = (seconds: number) => 30_000 + seconds * 100;
const SECOND_WIND = 8_000;

type Pending = Message & { id: string; conversationId: string; private: boolean; earlier?: TurnRequest["earlier"]; made?: TurnRequest["made"]; cut?: TurnRequest["cut"]; deliveries: Delivery[]; asked: boolean; /** It failed, so nothing is at work on it here. */ stuck?: boolean };

/** Throws away uploads that will never be sent. */
function discard(message: Pending | null) {
  for (const { draft } of message?.deliveries ?? []) void api(`media/${draft.id}`, { method: "DELETE" }).catch(() => {});
}

const renewed = (media: Draft[]) => media.map((item) => ({ ...item, id: crypto.randomUUID() }));

async function micAllowed(): Promise<boolean> {
  try {
    const status = await navigator.permissions.query({ name: "microphone" as PermissionName });
    return status.state === "granted";
  } catch {
    return false;
  }
}

type Options = {
  initial: TalkState;
  voice: VoiceId;
  original: boolean;
  /** Read when a message is first sent, not when it is tried again. */
  about: () => { conversationId: string; private: boolean; earlier?: TurnRequest["earlier"]; made?: TurnRequest["made"]; cut?: TurnRequest["cut"] };
  /** They spoke over a reply after hearing this many of its words. */
  onCut: (cut: NonNullable<TurnRequest["cut"]>) => void;
  onSaved: (turn: Turn, sent: Draft[]) => void;
  /** Hands back something they had put together, so cancelling does not lose it. */
  onReturned: (message: Message) => void;
};

/** Everything that happens between tapping the mic and Lilt going quiet again. */
export function useTalk(options: Options) {
  const [state, setState] = useState<TalkState>(options.initial);
  const [stage, setStage] = useState<Stage>({ name: "listening" });
  const [notes, setNotes] = useState<string[]>([]);
  const [words, setWords] = useState<Word[]>([]);
  const [help, setHelp] = useState<{ danger: Danger; country: string | null } | null>(null);
  const [micNote, setMicNote] = useState<string | null>(null);
  const level = useRef<() => number>(() => 0);
  const clock = useRef<() => number>(() => 0);
  const latest = useRef(options);
  useEffect(() => {
    latest.current = options;
  });

  const recording = useRef<Recording | null>(null);
  const speaker = useRef<Speaker | null>(null);
  const request = useRef<AbortController | null>(null);
  const pending = useRef<Pending | null>(null);
  /** The reply being spoken and its words so far. */
  const saying = useRef<{ turn: string; words: Word[] } | null>(null);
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
    silence();
    level.current = () => 0;
  }, []);

  const drop = useCallback(() => {
    const message = pending.current;
    pending.current = null;
    if (!message) return;
    // Once a message has been asked about, the server may be reading its files. After it failed, letting go of it means deleting it.
    if (!message.asked) discard(message);
    else if (message.stuck) void write("POST", `turns/${message.id}/cancel`).catch(() => {}).then(() => discard(message));
  }, []);

  const send = useCallback(async () => {
    const message = pending.current;
    if (!message) return setState("idle");
    message.stuck = false;
    quiet();
    const mine = round.current;
    const current = () => mine === round.current;
    if (!navigator.onLine) return setState("offline");
    const waiting: Stage = { name: message.media.length === 0 ? "reading" : message.media.some((item) => item.kind === "audio") ? "listening" : "looking" };
    setStage(message.deliveries.every((item) => item.done) ? waiting : { name: "uploading", share: 0 });
    setNotes([]);
    setWords([]);
    setHelp(null);
    saying.current = { turn: message.id, words: [] };
    const said = saying.current.words;
    setState("thinking");

    const controller = new AbortController();
    request.current = controller;
    const voice = (speaker.current = new Speaker(await wakeAudio()));
    const seconds = message.media.reduce((sum, item) => sum + item.seconds, 0);
    let spoke = false;
    let saved = false;
    let timer = 0;
    let nudge = 0;
    const patience = (ms: number) => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => controller.abort("slow"), ms);
    };
    const finish = (stored: Turn) => {
      // A private talk is not stored, so its recordings only exist here.
      const turn = message.private ? { ...stored, media: message.media.map(({ id, kind, type, seconds, peaks }) => ({ id, kind, type, seconds, peaks })) } : stored;
      // Saved even if they have already interrupted and moved on.
      saved = true;
      if (pending.current?.id === message.id) pending.current = null;
      latest.current.onSaved(turn, message.media);
      if (!message.private) announceChange();
    };

    try {
      patience(UPLOAD_PATIENCE);
      await ensureAccount();
      const bytes = message.media.reduce((sum, item) => sum + item.blob.size, 0);
      let before = 0;
      for (const delivery of message.deliveries) {
        const size = delivery.draft.blob.size;
        await delivery.send(controller.signal, (share) => {
          patience(UPLOAD_PATIENCE);
          if (current()) setStage({ name: "uploading", share: (before + share * size) / bytes });
        });
        before += size;
      }
      if (current()) setStage(waiting);

      // The last try may have arrived with only its answer lost. Then there is nothing left to ask for.
      if (message.asked) {
        patience(replyPatience(seconds));
        const turn = await settled(message.id, controller.signal);
        if (turn) {
          finish(turn);
          if (current()) setState("idle");
          return;
        }
      }

      const body: TurnRequest = {
        id: message.id,
        conversation: message.conversationId,
        text: message.text,
        media: message.media.map((item) => item.id),
        zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        private: message.private,
        earlier: message.earlier,
        made: message.made,
        cut: message.cut,
        practice: message.practice,
      };
      patience(replyPatience(seconds));
      message.asked = true;
      const response = await api("turns", { method: "POST", body: JSON.stringify(body), signal: controller.signal });
      if (response.status === 429) {
        if (pending.current === message) pending.current = null;
        discard(message);
        if (current()) setState("limit");
        return;
      }
      if (response.status === 400 && message.media.length > 0) {
        // The server no longer has the files, so the next try sends them again.
        message.media = renewed(message.media);
        message.deliveries = message.media.map((draft) => new Delivery(draft));
      }
      if (!response.ok) throw new Error(`turn ${response.status}`);

      nudge = window.setTimeout(async () => {
        const line = await fetch(`/voice/wait-${latest.current.voice}.mp3`);
        if (line.ok && !spoke && current()) void voice.play(await line.arrayBuffer(), "");
      }, SECOND_WIND);

      let playing: Promise<void> = Promise.resolve();
      for await (const event of lines(response)) {
        if (event.type === "stage") {
          patience(replyPatience(seconds));
          if (current()) setStage(event.stage === "understanding" ? waiting : { name: event.stage });
        } else if (event.type === "heard") {
          patience(replyPatience(seconds));
          if (current() && event.notes.length > 0) {
            setNotes(event.notes);
            setStage({ name: message.media.every((item) => item.kind === "audio") ? "heard" : "noticed" });
          }
        } else if (event.type === "help") {
          patience(replyPatience(seconds));
          window.clearTimeout(nudge); // Nothing light-hearted now.
          if (current()) setHelp({ danger: event.danger, country: event.country });
        } else if (event.type === "voice") {
          spoke = true;
          window.clearTimeout(timer);
          window.clearTimeout(nudge);
          const bytes = event.audio === null ? null : Uint8Array.from(atob(event.audio), (char) => char.charCodeAt(0)).buffer;
          const piece = event.text.split(/\s+/).filter(Boolean).map((text) => ({ text, at: Infinity }));
          said.push(...piece);
          if (current()) setWords((list) => [...list, ...piece]);
          playing = voice.play(bytes, event.text, (sound, at) => {
            if (!current()) return;
            const times = wordTimes(piece.map((word) => word.text), sound);
            piece.forEach((word, index) => (word.at = at + times[index]));
            level.current = voice.level;
            clock.current = voice.now;
            setState("replying");
          });
        } else if (event.type === "voice-end") {
          // Stays on the reply until the turn is saved, so the screen never empties in between.
          void playing.then(() => current() && (level.current = () => 0));
        } else if (event.type === "saved") {
          finish(event.turn);
        } else if (event.type === "cancelled") {
          return;
        } else if (event.code === "limit") {
          if (pending.current === message) pending.current = null;
          discard(message);
          if (current()) setState("limit");
          return;
        } else {
          throw new Error(event.code);
        }
      }
      if (!saved && !spoke) throw new Error("no reply");
      await playing;
      if (current()) setState("idle"); // Also when a reply was saved without any sound.
    } catch (error) {
      if (!current()) return;
      message.stuck = true;
      voice.stop();
      level.current = () => 0;
      if (saved) setState("idle");
      else if (error instanceof NotTaken) {
        pending.current = null;
        discard(message);
        setState("refused");
        if (message.text) latest.current.onReturned({ text: message.text, media: [] }); // Their words are still good.
      } else if (controller.signal.aborted) setState("slow");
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

  /** Sends words, recordings and pictures as one message. */
  const submit = useCallback(
    async (message: Message) => {
      void wakeAudio(); // Inside the tap, or phones refuse to play the reply.
      const { conversationId, private: hidden, earlier, made, cut } = latest.current.about();
      drop();
      pending.current = {
        ...message,
        id: crypto.randomUUID(),
        conversationId,
        private: hidden,
        earlier,
        made,
        cut,
        deliveries: message.media.map((draft) => new Delivery(draft)),
        asked: false,
      };
      await send();
    },
    [drop, send],
  );

  const finish = useCallback(async () => {
    const active = recording.current;
    if (!active) return;
    recording.current = null;
    window.clearTimeout(cap.current);
    navigator.vibrate?.(15);
    setStage({ name: "listening" });
    setNotes([]);
    setState("thinking");
    const mine = round.current;
    const { blob, seconds, peaks } = await active.stop();
    if (mine !== round.current) return;
    if (seconds < SHORTEST) {
      level.current = () => 0;
      return setState("idle");
    }
    const draft: Draft = { id: crypto.randomUUID(), kind: "audio", type: blob.type, seconds, peaks, blob, url: URL.createObjectURL(blob), originalSound: latest.current.original };
    await submit({ text: "", media: [draft], spoken: true });
  }, [submit]);

  const listen = useCallback(async () => {
    if (state === "replying" && saying.current) {
      const now = clock.current();
      latest.current.onCut({ turn: saying.current.turn, words: saying.current.words.filter((word) => word.at <= now).length });
    }
    quiet();
    const mine = round.current;
    drop();
    try {
      const active = await record(latest.current.original);
      if (mine !== round.current) return active.cancel();
      recording.current = active;
      level.current = active.level;
      setMicNote(active.note);
      navigator.vibrate?.(15);
      setState("listening");
      cap.current = window.setTimeout(() => void finish(), LIMITS.audioSeconds * 1000);
    } catch (error) {
      console.error("mic", error);
      if (mine === round.current) setState("denied");
    }
  }, [drop, finish, quiet, state]);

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
      drop();
      setState(next);
    },
    [drop, quiet],
  );

  /** Stops a message on its way. A plain spoken clip is dropped, anything put together by hand comes back. */
  const cancel = useCallback(async () => {
    const message = pending.current;
    pending.current = null;
    reset();
    request.current?.abort("cancelled");
    if (!message) return;
    if (message.asked) {
      const answer = await write<{ cancelled: boolean }>("POST", `turns/${message.id}/cancel`).catch(() => null);
      if (answer?.cancelled === false && !message.private) {
        // Too late: it was already saved, so it is shown instead of hidden.
        const turn = await settled(message.id, AbortSignal.timeout(20_000)).catch(() => null);
        if (turn) return latest.current.onSaved(turn, message.media);
      }
    }
    discard(message);
    if (!message.spoken) latest.current.onReturned({ text: message.text, media: renewed(message.media) });
  }, [reset]);

  // The message waits for the connection, then sends itself.
  useEffect(() => {
    if (state !== "offline") return;
    const retry = () => void send();
    window.addEventListener("online", retry);
    return () => window.removeEventListener("online", retry);
  }, [send, state]);

  // Closing the page now would lose what they said.
  const unsent = state === "offline" || state === "failed" || state === "slow" || state === "listening" || (state === "thinking" && stage.name === "uploading");
  useEffect(() => {
    if (!unsent) return;
    const warn = (event: BeforeUnloadEvent) => (pending.current || recording.current) && event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsent]);

  useEffect(
    () => () => {
      quiet();
      request.current?.abort("left");
    },
    [quiet],
  );

  return { state, stage, notes, help, words, micNote, level, clock, tap, listen, submit, cancel, reset };
}

/** The saved turn, waiting while the server still works on it. Null when it never got there. */
async function settled(id: string, signal: AbortSignal): Promise<Turn | null> {
  for (;;) {
    signal.throwIfAborted();
    const response = await api(`turns/${id}`, { signal });
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`turn ${response.status}`);
    const answer: { status: "saved"; turn: Turn } | { status: "working" } = await response.json();
    if (answer.status === "saved") return answer.turn;
    await new Promise((resolve) => window.setTimeout(resolve, 1500));
  }
}

async function* lines(response: Response): AsyncGenerator<TurnEvent> {
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    const parts = (buffer + value).split("\n");
    buffer = parts.pop()!;
    for (const part of parts) if (part) yield JSON.parse(part);
  }
}
