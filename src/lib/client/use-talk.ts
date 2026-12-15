"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { noteDone, noteSent, type Sent, type Unsent } from "@/lib/client/drafts";
import { LIMITS, type Draft } from "@/lib/client/media-file";
import { micOpen, silence } from "@/lib/client/one-sound";
import { remember } from "@/lib/client/spoken";
import { announceChange, api, ensureAccount, write } from "@/lib/client/session";
import { Delivery, NotTaken } from "@/lib/client/upload";
import { record, Speaker, wakeAudio, wordTimes, type Recording } from "@/lib/client/voice";
import type { Danger } from "@/lib/help";
import type { Turn, TurnEvent, TurnRequest, VoiceId } from "@/lib/types";

/** Where the message is that was sent last. The microphone is apart from it, so the next one can be made meanwhile. */
export type TalkState = "idle" | "thinking" | "replying" | "limit" | "offline" | "failed" | "slow" | "refused";
export type Mic = "off" | "permission" | "denied" | "on";

/** What is happening while someone waits. */
export type Stage = { name: "uploading"; share: number } | { name: "reading" | "listening" | "looking" | "heard" | "noticed" | Exclude<Extract<TurnEvent, { type: "stage" }>["stage"], "understanding"> };

/** A caption word and when it is spoken, on the speaker's clock. Infinity until its piece of sound begins. */
export type Word = { text: string; at: number };

/** Why something they sent is theirs again. */
export type Why = "cancelled" | "limit" | "refused" | "lost" | "edit";

const SHORTEST = 0.6;
const UPLOAD_PATIENCE = 60_000;
// Thirty seconds, plus a little for each second sent. Every sign of life starts it again.
const replyPatience = (seconds: number) => 30_000 + seconds * 100;

type About = { conversationId: string; private: boolean; speak: boolean; earlier?: TurnRequest["earlier"]; before?: TurnRequest["before"]; made?: TurnRequest["made"]; cut?: TurnRequest["cut"] };
type Pending = Unsent & About & { id: string; deliveries: Delivery[]; asked: boolean; /** It failed, so nothing is at work on it here. */ stuck?: boolean; /** Sent before this page was opened. Only its answer is waited for. */ found?: boolean; files: number };

/** What the screen shows of the message that has no saved reply yet. */
export type OnItsWay = Pick<Unsent, "text" | "media" | "look"> & { /** Files that were sent before a refresh, and are not here to be shown. */ files: number };

/** Throws away uploads that will never be sent. */
function discard(message: Pending | null) {
  for (const { draft } of message?.deliveries ?? []) void api(`media/${draft.id}`, { method: "DELETE" }).catch(() => {});
}

/** The same files under new names, because the server may already have used the old ones. */
function renewed({ text, media, look, tries }: Unsent): Unsent {
  const next = media.map((item) => ({ ...item, id: crypto.randomUUID() }));
  return { text, media: next, look, tries: Object.fromEntries(media.flatMap((item, at) => (tries[item.id] ? [[next[at].id, tries[item.id]]] : []))) };
}

/** False when the browser will not say, so the person is told what it is for before the browser asks. */
export async function allowed(device: "microphone" | "camera"): Promise<boolean> {
  try {
    const status = await navigator.permissions.query({ name: device as PermissionName });
    return status.state === "granted";
  } catch {
    return false;
  }
}

type Options = {
  initial: { state: TalkState; mic: Mic };
  voice: VoiceId;
  original: boolean;
  /** Read when a message is first sent, not when it is tried again. */
  /** Read when a message goes, with its words. */
  about: (text: string) => About;
  /** They spoke over a reply after hearing this many of its words. */
  onCut: (cut: NonNullable<TurnRequest["cut"]>) => void;
  /** They finished a recording. Whether it goes at once is up to the screen. */
  onRecorded: (draft: Draft) => void;
  onSaved: (turn: Turn, sent: Draft[]) => void;
  /** Hands back something they had put together, so that nothing is lost. */
  onReturned: (message: Unsent, why: Why, /** Files that could not be handed back. */ missing: number) => void;
  /** The screen is going away while something was unfinished. */
  onParked: (message: Partial<Unsent>) => void;
};

/** Everything that happens between sending something and Lilt going quiet again, whichever way the conversation is shown. */
export function useTalk(options: Options) {
  const [state, setState] = useState<TalkState>(options.initial.state);
  const [mic, setMic] = useState<Mic>(options.initial.mic);
  const [waiting, setWaiting] = useState<OnItsWay | null>(null);
  const [stage, setStage] = useState<Stage>({ name: "listening" });
  const [notes, setNotes] = useState<string[]>([]);
  const [words, setWords] = useState<Word[]>([]);
  const [text, setText] = useState("");
  const [stopped, setStopped] = useState(false);
  const [help, setHelp] = useState<{ danger: Danger; country: string | null } | null>(null);
  const [micNote, setMicNote] = useState<string | null>(null);
  const level = useRef<() => number>(() => 0);
  const clock = useRef<() => number>(() => 0);
  const latest = useRef(options);
  const now = useRef({ state, mic });
  useEffect(() => {
    latest.current = options;
    now.current = { state, mic };
  });

  const recording = useRef<Recording | null>(null);
  const speaker = useRef<Speaker | null>(null);
  const request = useRef<AbortController | null>(null);
  const pending = useRef<Pending | null>(null);
  /** The reply being spoken and its words so far. */
  const saying = useRef<{ turn: string; words: Word[] } | null>(null);
  const cap = useRef(0);
  // Every message starts a new round. Anything still arriving from an older round is ignored.
  const round = useRef(0);
  const opening = useRef(0);

  /** Ends what is being shown and said of the last message. */
  const quiet = useCallback(() => {
    round.current++;
    speaker.current?.stop();
    speaker.current = null;
    silence();
    if (!recording.current) level.current = () => 0;
  }, []);

  /** Closes the microphone without keeping anything. */
  const closeMic = useCallback(() => {
    opening.current++;
    window.clearTimeout(cap.current);
    recording.current?.cancel();
    recording.current = null;
    level.current = () => 0;
    setMic("off");
  }, []);

  /** Lets go of the message. What the server has of it is deleted, unless it is still being answered. */
  const drop = useCallback(() => {
    const message = pending.current;
    pending.current = null;
    setWaiting(null);
    if (!message) return;
    noteDone(message.conversationId, message.id);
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
    const reading: Stage = { name: message.media.length + message.look.length === 0 ? "reading" : [...message.media, ...message.look].some((item) => item.kind === "audio") ? "listening" : "looking" };
    setStage(message.deliveries.every((item) => item.done) ? reading : { name: "uploading", share: 0 });
    setNotes([]);
    setWords([]);
    setText("");
    setStopped(false);
    setHelp(null);
    saying.current = { turn: message.id, words: [] };
    const said = saying.current.words;
    setState("thinking");

    const controller = new AbortController();
    request.current = controller;
    const seconds = [...message.media, ...message.look].reduce((sum, item) => sum + item.seconds, 0);
    let answered = false;
    let saved = false;
    let timer = 0;
    const patience = (ms: number) => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => controller.abort("slow"), ms);
    };
    const finish = (stored: Turn) => {
      // A private talk is not stored, so its recordings only exist here.
      const turn = message.private ? { ...stored, media: message.media.map(({ id, kind, type, seconds, peaks }) => ({ id, kind, type, seconds, peaks })) } : stored;
      // Saved even if they have already interrupted and moved on.
      saved = true;
      noteDone(message.conversationId, message.id);
      if (pending.current?.id === message.id) {
        pending.current = null;
        setWaiting(null);
      }
      latest.current.onSaved(turn, message.media);
      if (!message.private) announceChange();
    };
    const giveBack = (why: Why, unsent: Unsent = renewed(message), missing = message.files - message.media.length) => {
      noteDone(message.conversationId, message.id);
      if (pending.current !== message) return;
      pending.current = null;
      setWaiting(null);
      latest.current.onReturned(unsent, why, missing);
    };
    let voice: Speaker | null = null;

    try {
      patience(UPLOAD_PATIENCE);
      if (message.speak && !message.found) voice = speaker.current = new Speaker(await wakeAudio(), () => current() && setStopped(true));
      await ensureAccount();
      const bytes = message.media.reduce((sum, item) => sum + item.blob.size, 0);
      let before = 0;
      for (const delivery of message.deliveries) {
        const size = delivery.draft.blob.size;
        try {
          await delivery.send(controller.signal, (share) => {
            patience(UPLOAD_PATIENCE);
            if (current()) setStage({ name: "uploading", share: (before + share * size) / bytes });
          });
        } catch (error) {
          if (!(error instanceof NotTaken)) throw error;
          // Only this file is at fault. Everything else they put together is still good.
          discard(message);
          if (current()) setState("refused");
          const rest = message.media.filter((item) => item !== delivery.draft);
          return giveBack("refused", renewed({ ...message, media: rest }), 1);
        }
        before += size;
      }
      if (current()) setStage(reading);

      // The last try may have arrived with only its answer lost. Then there is nothing left to ask for.
      if (message.asked) {
        patience(replyPatience(seconds));
        const turn = await settled(message.id, controller.signal, () => patience(replyPatience(seconds)), message.found);
        if (turn) {
          finish(turn);
          if (current()) setState("idle");
          return;
        }
        if (message.found) {
          if (current()) setState("idle");
          return giveBack("lost");
        }
      }

      const body: TurnRequest = {
        id: message.id,
        conversation: message.conversationId,
        text: message.text,
        media: message.media.map((item) => item.id),
        look: message.look.map((item) => item.id),
        speak: message.speak,
        zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        private: message.private,
        earlier: message.earlier,
        before: message.before,
        made: message.made,
        cut: message.cut,
        practice: message.media.map((item) => message.tries[item.id]).find(Boolean),
      };
      patience(replyPatience(seconds));
      message.asked = true;
      const response = await api("turns", { method: "POST", body: JSON.stringify(body), signal: controller.signal });
      if (response.status === 429) {
        discard(message);
        if (current()) setState("limit");
        return giveBack("limit");
      }
      if (response.status === 400 && message.media.length > 0) {
        // The server no longer has the files, so the next try sends them again.
        Object.assign(message, renewed(message));
        message.deliveries = message.media.map((draft) => new Delivery(draft));
      }
      if (!response.ok) throw new Error(`turn ${response.status}`);

      let playing: Promise<void> = Promise.resolve();
      const sound: (ArrayBuffer | null)[] = [];
      for await (const event of lines(response)) {
        if (event.type === "stage") {
          patience(replyPatience(seconds));
          if (current()) setStage(event.stage === "understanding" ? reading : { name: event.stage });
        } else if (event.type === "heard") {
          patience(replyPatience(seconds));
          if (current() && event.notes.length > 0) {
            setNotes(event.notes);
            setStage({ name: message.media.every((item) => item.kind === "audio") ? "heard" : "noticed" });
          }
        } else if (event.type === "help") {
          patience(replyPatience(seconds));
          if (current()) setHelp({ danger: event.danger, country: event.country });
        } else if (event.type === "text") {
          patience(replyPatience(seconds));
          if (!voice) {
            answered = true;
            if (current()) setState("replying");
          }
          if (current()) setText((before) => [before, event.text].filter(Boolean).join(" "));
        } else if (event.type === "voice") {
          answered = true;
          window.clearTimeout(timer);
          if (!voice) continue;
          const bytes = event.audio === null ? null : Uint8Array.from(atob(event.audio), (char) => char.charCodeAt(0)).buffer;
          sound.push(bytes && bytes.slice(0)); // Playing one uses it up.
          const piece = event.text.split(/\s+/).filter(Boolean).map((text) => ({ text, at: Infinity }));
          said.push(...piece);
          if (current()) setWords((list) => [...list, ...piece]);
          playing = voice.play(bytes, event.text, (buffer, at) => {
            if (!current()) return;
            const times = wordTimes(piece.map((word) => word.text), buffer);
            piece.forEach((word, index) => (word.at = at + times[index]));
            if (!recording.current) level.current = voice!.level;
            clock.current = voice!.now;
            setState("replying");
          });
          if (voice.stopped && current()) setState("replying"); // They turned the sound off, so it is read.
        } else if (event.type === "voice-end") {
          remember(message.id, sound);
          // Stays on the reply until the turn is saved, so the screen never empties in between.
          void playing.then(() => current() && !recording.current && (level.current = () => 0));
        } else if (event.type === "saved") {
          finish(event.turn);
        } else if (event.type === "cancelled") {
          return;
        } else if (event.code === "limit") {
          discard(message);
          voice?.stop();
          if (current()) setState("limit");
          return giveBack("limit");
        } else {
          throw new Error(event.code);
        }
      }
      if (!saved && !answered) throw new Error("no reply");
      await playing;
      if (current()) setState("idle"); // Also when a reply was saved without any sound.
    } catch (error) {
      if (!current()) return;
      voice?.stop();
      if (!recording.current) level.current = () => 0;
      if (saved) return setState("idle");
      message.stuck = true;
      if (controller.signal.aborted) setState("slow");
      else if (!navigator.onLine) setState("offline");
      else {
        console.error("talk", error);
        setState("failed");
      }
    } finally {
      window.clearTimeout(timer);
    }
  }, [quiet]);

  const begin = useCallback(
    async (message: Pending) => {
      drop();
      pending.current = message;
      setWaiting({ text: message.text, media: message.media, look: message.look, files: message.files - message.media.length });
      if (!message.private) noteSent(message.conversationId, { id: message.id, text: message.text, files: message.files, unsent: message });
      await send();
    },
    [drop, send],
  );

  /** Notes how much of a reply they had heard, when they speak or write over it. */
  const cutIn = useCallback(() => {
    if (now.current.state !== "replying" || !saying.current || speaker.current?.stopped !== false) return;
    const time = clock.current();
    latest.current.onCut({ turn: saying.current.turn, words: saying.current.words.filter((word) => word.at <= time).length });
  }, []);

  /** Sends words, recordings and pictures as one message. */
  const submit = useCallback(
    async (message: Unsent) => {
      void wakeAudio(); // Inside the tap, or phones refuse to play the reply.
      const { text, media, look, tries } = message;
      await begin({ text: text.trim(), media, look, tries, ...latest.current.about(text), id: crypto.randomUUID(), deliveries: media.map((draft) => new Delivery(draft)), asked: false, files: media.length });
    },
    [begin],
  );

  /** Waits for the reply to something that was sent before this screen was opened. */
  const recover = useCallback(
    async ({ id, text, files, unsent }: Sent) => {
      const { conversationId } = latest.current.about("");
      await begin({ text, media: unsent?.media ?? [], look: unsent?.look ?? [], tries: unsent?.tries ?? {}, conversationId, private: false, speak: false, id, deliveries: [], asked: true, found: true, files });
    },
    [begin],
  );

  const finish = useCallback(async () => {
    const active = recording.current;
    if (!active) return;
    recording.current = null;
    window.clearTimeout(cap.current);
    navigator.vibrate?.(15);
    const mine = opening.current;
    const draft = await drafted(active, latest.current.original);
    if (mine !== opening.current) return;
    level.current = () => 0;
    setMic("off");
    if (draft) latest.current.onRecorded(draft);
  }, []);

  /** Opens the microphone. Speaking over a reply ends it, or only its sound when they can read the rest. */
  const listen = useCallback(
    async (over: boolean) => {
      if (over) {
        cutIn();
        quiet();
        if (!pending.current?.stuck) {
          pending.current = null; // It is still saved when it is ready.
          setWaiting(null);
        }
        setState("idle");
      } else speaker.current?.stop();
      const mine = ++opening.current;
      try {
        const active = await record(latest.current.original);
        if (mine !== opening.current) return active.cancel();
        recording.current = active;
        level.current = active.level;
        setMicNote(active.note);
        navigator.vibrate?.(15);
        setMic("on");
        cap.current = window.setTimeout(() => void finish(), LIMITS.audioSeconds * 1000);
      } catch (error) {
        console.error("mic", error);
        if (mine === opening.current) setMic("denied");
      }
    },
    [cutIn, finish, quiet],
  );

  /** The microphone button, in either view. "over" is true where speaking over a reply ends it. */
  const tapMic = useCallback(
    async (over: boolean) => {
      if (now.current.mic === "on") return finish();
      if (now.current.mic === "permission" || micOpen()) return; // Something else is recording, such as a try.
      void wakeAudio(); // Inside the tap, or phones refuse to play the reply.
      if (now.current.state === "replying" || (await allowed("microphone"))) return listen(over);
      setMic("permission");
    },
    [finish, listen],
  );

  const retry = useCallback(() => {
    void wakeAudio();
    return send();
  }, [send]);

  /** Back to rest. Whatever did not go through is let go of. */
  const reset = useCallback(() => {
    quiet();
    drop();
    setState("idle");
  }, [drop, quiet]);

  /** Takes a message that did not go through apart again, to be changed. */
  const edit = useCallback(() => {
    const message = pending.current;
    if (!message) return;
    const unsent = renewed(message);
    const missing = message.files - message.media.length;
    reset();
    latest.current.onReturned(unsent, "edit", missing);
  }, [reset]);

  /** Only the sound ends. The words stay, and the microphone stays closed. */
  const hushNow = useCallback(() => speaker.current?.stop(), []);

  /** Stops a message on its way and hands it back. */
  const cancel = useCallback(async () => {
    const message = pending.current;
    pending.current = null;
    quiet();
    setWaiting(null);
    setState("idle");
    request.current?.abort("cancelled");
    if (!message) return;
    noteDone(message.conversationId, message.id);
    if (message.asked) {
      const answer = await write<{ cancelled: boolean }>("POST", `turns/${message.id}/cancel`).catch(() => null);
      if (answer?.cancelled === false && !message.private) {
        // Too late: it was already saved, so it is shown instead of hidden.
        const turn = await settled(message.id, AbortSignal.timeout(20_000)).catch(() => null);
        if (turn) return latest.current.onSaved(turn, message.media);
      }
    }
    discard(message);
    latest.current.onReturned(renewed(message), "cancelled", message.files - message.media.length);
  }, [quiet]);

  // The message waits for the connection, then sends itself.
  useEffect(() => {
    if (state !== "offline") return;
    const retry = () => void send();
    window.addEventListener("online", retry);
    return () => window.removeEventListener("online", retry);
  }, [send, state]);

  // Closing the page now would lose what they said.
  const unsent = mic === "on" || state === "offline" || state === "failed" || state === "slow" || (state === "thinking" && stage.name === "uploading");
  useEffect(() => {
    if (!unsent) return;
    const warn = (event: BeforeUnloadEvent) => (pending.current || recording.current) && event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsent]);

  useEffect(
    () => () => {
      const { onParked, original } = latest.current;
      const active = recording.current;
      recording.current = null;
      opening.current++;
      window.clearTimeout(cap.current);
      // However they left, what they were saying is there when they come back.
      if (active) void drafted(active, original).then((draft) => draft && onParked({ media: [draft] }));
      const message = pending.current;
      pending.current = null;
      if (message && (message.private || !message.asked || (message.stuck && !message.found))) {
        noteDone(message.conversationId, message.id);
        onParked(renewed(message));
        if (message.asked) void write("POST", `turns/${message.id}/cancel`).catch(() => {}).then(() => discard(message));
        else discard(message);
      }
      quiet();
      request.current?.abort("left");
    },
    [quiet],
  );

  return { state, mic, waiting, stage, notes, help, words, text, stopped, micNote, level, clock, tapMic, listen, closeMic, retry, recover, submit, cancel, edit, hushNow, cutIn, reset };
}

/** A finished recording, ready to be looked at or sent. Null when it was only a slip. */
async function drafted(active: Recording, original: boolean): Promise<Draft | null> {
  const { blob, seconds, peaks } = await active.stop();
  if (seconds < SHORTEST) return null;
  return { id: crypto.randomUUID(), kind: "audio", type: blob.type, seconds, peaks, blob, url: URL.createObjectURL(blob), originalSound: original };
}

/** The saved turn, waiting while the server still works on it. Null when it never got there. */
async function settled(id: string, signal: AbortSignal, onAlive?: () => void, /** It may have been sent only a moment ago. */ fresh?: boolean): Promise<Turn | null> {
  for (let unknown = fresh ? 0 : 1; ; ) {
    signal.throwIfAborted();
    const response = await api(`turns/${id}`, { signal });
    if (response.status === 404) {
      if (unknown++ > 0) return null;
      await new Promise((resolve) => window.setTimeout(resolve, 2000));
      continue;
    }
    if (!response.ok) throw new Error(`turn ${response.status}`);
    const answer: { status: "saved"; turn: Turn } | { status: "working" } = await response.json();
    if (answer.status === "saved") return answer.turn;
    onAlive?.();
    await new Promise((resolve) => window.setTimeout(resolve, 1500));
  }
}

export async function* lines(response: Response): AsyncGenerator<TurnEvent> {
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
