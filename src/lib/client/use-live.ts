"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Exchanges, voiced } from "@/lib/exchanges";
import type { Danger } from "@/lib/help";
import { holdQuiet } from "@/lib/client/one-sound";
import { announceChange, api, ensureAccount } from "@/lib/client/session";
import { allowed, lines } from "@/lib/client/use-talk";
import { meter, release, wakeAudio } from "@/lib/client/voice";
import type { CallEvent, CallRequest, Turn } from "@/lib/types";

/** "saving": it is over for them, and the last things said are still being written down. */
export type CallState = "off" | "permission" | "connecting" | "on" | "saving";
/** Who is heard right now. Nobody means Sennie is listening. */
export type Speaking = "you" | "lilt" | null;
export type CallStage = Extract<CallEvent, { type: "working" }>["stage"];
export type CallOver = Extract<CallEvent, { type: "over" }>["why"] | "denied";

type Options = {
  /** Read each time the server is asked, because a private call brings along what is on the screen by then. */
  about: () => Pick<CallRequest, "conversation" | "private" | "earlier" | "before" | "made">;
  onSaved: (turn: Turn, /** The help numbers came up over it. */ careful: boolean) => void;
  onOver: (why: CallOver, /** Whether they ever got to talk. */ connected: boolean) => void;
};

const CONNECT_PATIENCE = 45_000;
const GATHER_PATIENCE = 2_000;
/** After a lost connection the server has this long to say what it still saved. */
const LOST_PATIENCE = 10_000;
/** Louder than this on the meter is someone talking. */
const LOUD = 0.14;
/**
 * Echo removal, so that Sennie does not hear its own voice. No noise removal: it takes away crying, animals and music along with the
 * noise. No gain control either: it turns music and other sounds down and up as they play, and makes a quiet sound in the room loud.
 * Browsers may still do some of this themselves (iPhones do with echo removal on), so what they really did is written to the console.
 */
const CALL_SOUND: MediaTrackConstraints = { echoCancellation: true, noiseSuppression: false, autoGainControl: false };
/** The pause between two words is not silence yet. */
const PAUSE = 650;

/** The pieces of one call that have to be let go of. */
type Line = {
  ended: boolean;
  /** Known on this side. Otherwise the server says it. */
  why: CallOver | null;
  connected: boolean;
  helped: boolean;
  stopped: AbortController;
  events: RTCDataChannel | null;
  microphone: MediaStream | null;
  /** Turns off everything that listens or sounds. */
  letGo: (() => void)[];
};

/** The browser's offer, once it knows how it can be reached. */
async function offered(link: RTCPeerConnection): Promise<string> {
  await link.setLocalDescription(await link.createOffer());
  if (link.iceGatheringState !== "complete") {
    await new Promise<void>((resolve) => {
      link.addEventListener("icegatheringstatechange", () => link.iceGatheringState === "complete" && resolve());
      window.setTimeout(resolve, GATHER_PATIENCE);
    });
  }
  return link.localDescription!.sdp;
}

/** A live call: they talk, Sennie talks back, and nothing has to be sent. The sound goes straight between the browser and the voice. */
export function useLive(options: Options) {
  const [state, setState] = useState<CallState>("off");
  const [speaking, setSpeaking] = useState<Speaking>(null);
  const [stage, setStage] = useState<CallStage>(null);
  const [words, setWords] = useState({ you: "", lilt: "" });
  const [muted, setMuted] = useState(false);
  const [help, setHelp] = useState<{ danger: Danger; country: string | null } | null>(null);
  const level = useRef<() => number>(() => 0);
  const line = useRef<Line | null>(null);
  const latest = useRef(options);
  useEffect(() => {
    latest.current = options;
  });

  /** Silence at once, on both sides. What was said is still being saved. */
  const hangUp = useCallback((mine: Line, why: CallOver | null = null) => {
    if (mine.ended) return;
    mine.ended = true;
    mine.why ??= why;
    const open = mine.events?.readyState === "open";
    if (open) mine.events!.send(JSON.stringify({ type: "session.close", event_id: crypto.randomUUID() }));
    if (!mine.connected) mine.stopped.abort("ended"); // Nothing was said, so there is nothing to wait for.
    else if (why === "failed") window.setTimeout(() => mine.stopped.abort("lost"), LOST_PATIENCE);
    mine.microphone?.getAudioTracks().forEach((track) => (track.enabled = false));
    window.setTimeout(() => mine.letGo.splice(0).forEach((each) => each()), open ? 300 : 0); // Time for the goodbye to leave.
    level.current = () => 0;
    setSpeaking(null);
    setStage(null);
    setState((now) => (now === "on" || now === "connecting" ? "saving" : now));
  }, []);

  const connect = useCallback(async () => {
    if (line.current) return;
    const mine: Line = { ended: false, why: null, connected: false, helped: false, stopped: new AbortController(), events: null, microphone: null, letGo: [] };
    line.current = mine;
    setWords({ you: "", lilt: "" });
    setMuted(false);
    setHelp(null);
    setStage(null);
    setState("connecting");
    let why: CallOver = "failed";
    const late = window.setTimeout(() => !mine.connected && hangUp(mine, "failed"), CONNECT_PATIENCE);
    try {
      mine.letGo.push(holdQuiet());
      const audio = await wakeAudio();
      const microphone = await navigator.mediaDevices.getUserMedia({ audio: CALL_SOUND }).catch((error) => {
        console.error("mic", error);
        why = "denied";
        throw error;
      });
      mine.microphone = microphone;
      mine.letGo.push(() => release(microphone));
      const [track] = microphone.getAudioTracks();
      if (track) {
        const { echoCancellation, noiseSuppression, autoGainControl, sampleRate, channelCount } = track.getSettings();
        console.info("call microphone", { echoCancellation, noiseSuppression, autoGainControl, sampleRate, channelCount });
      }
      if (mine.ended) return;

      const link = new RTCPeerConnection();
      mine.letGo.push(() => link.close());
      const meterOf = (stream: MediaStream) => {
        const source = audio.createMediaStreamSource(stream);
        const analyser = audio.createAnalyser();
        source.connect(analyser);
        mine.letGo.push(() => source.disconnect());
        return meter(analyser);
      };
      const you = meterOf(microphone);
      let lilt = () => 0;
      microphone.getAudioTracks().forEach((track) => {
        link.addTrack(track, microphone);
        track.addEventListener("ended", () => hangUp(mine, "failed")); // Unplugged, or taken back in the browser.
      });
      link.addEventListener("track", ({ streams, track }) => {
        const stream = streams[0] ?? new MediaStream([track]);
        const player = new Audio();
        player.srcObject = stream;
        void player.play().catch((error) => console.error("call sound", error));
        mine.letGo.push(() => {
          player.pause();
          player.srcObject = null;
        });
        lilt = meterOf(stream);
      });
      link.addEventListener("connectionstatechange", () => link.connectionState === "failed" && hangUp(mine, "failed"));

      // Whose turn it is, from the sound itself: the words come a little later.
      let who: Speaking = null;
      let until = 0;
      const listening = window.setInterval(() => {
        const now = performance.now();
        const loud: Speaking = lilt() > LOUD ? "lilt" : you() > LOUD ? "you" : null;
        if (loud) until = now + PAUSE;
        if ((loud ?? (now < until ? who : null)) === who) return;
        who = loud;
        setSpeaking(who);
      }, 100);
      mine.letGo.push(() => window.clearInterval(listening));
      level.current = () => (who === "lilt" ? lilt() : you());

      const said = new Exchanges(() => {});
      const events = (mine.events = link.createDataChannel("oai-events"));
      events.addEventListener("message", ({ data }) => {
        const event = JSON.parse(String(data)) as { type: string; delta?: string; start_ms?: number; end_ms?: number };
        if (event.type === "session.started") {
          mine.connected = true;
          if (!mine.ended) setState("on");
        } else if (event.type === "session.closed") hangUp(mine);
        else if (event.type === "session.input_transcript.delta" || event.type === "session.output_transcript.delta") {
          said.add({ who: event.type === "session.input_transcript.delta" ? "you" : "lilt", text: event.delta ?? "", start: event.start_ms ?? 0, end: event.end_ms ?? 0 });
          setWords({ you: said.now.you, lilt: voiced(said.now.lilt) });
        }
      });

      const offer = await offered(link);
      await ensureAccount();
      if (mine.ended) return;
      const ask = async (how: { offer: string } | { pass: string; sound?: string }) => {
        const body: CallRequest = { ...latest.current.about(), zone: Intl.DateTimeFormat().resolvedOptions().timeZone, ...how };
        const response = await api("live", { method: "POST", body: JSON.stringify(body), signal: mine.stopped.signal });
        if (!response.ok) throw new Error(`live ${response.status}`);
        return response;
      };
      const follow = async (response: Response): Promise<void> => {
        let over = false;
        let next: Promise<void> | null = null;
        for await (const event of lines<CallEvent>(response)) {
          if (event.type === "answer") await link.setRemoteDescription({ type: "answer", sdp: event.answer });
          else if (event.type === "working") setStage(mine.ended ? null : event.stage);
          else if (event.type === "help") {
            mine.helped = true;
            setHelp({ danger: event.danger, country: event.country });
          } else if (event.type === "saved") {
            latest.current.onSaved(event.turn, mine.helped || event.turn.danger !== null);
            mine.helped = false;
            if (!latest.current.about().private) announceChange();
          } else if (event.type === "again") {
            next = ask({ pass: event.pass, sound: event.sound }).then(follow);
            next.catch(() => {}); // Waited for below, once this one has said everything.
          } else {
            over = true;
            why = event.why;
          }
        }
        if (next) return next;
        if (!over) throw new Error("the call was cut off");
      };
      await follow(await ask({ offer }));
    } catch (error) {
      if (!mine.stopped.signal.aborted) console.error("call", error);
    } finally {
      window.clearTimeout(late);
      hangUp(mine);
      mine.letGo.splice(0).forEach((each) => each());
      if (line.current === mine) {
        line.current = null;
        setState("off");
        setHelp(null);
        latest.current.onOver(mine.why ?? why, mine.connected);
      }
    }
  }, [hangUp]);

  const end = useCallback(() => {
    if (line.current) hangUp(line.current, "ended");
    else setState("off");
  }, [hangUp]);

  /** The voice button. Asks first when the browser has not been asked yet. */
  const start = useCallback(async () => {
    if (line.current) return;
    void wakeAudio(); // Inside the tap, or phones stay silent.
    if (await allowed("microphone")) void connect();
    else setState("permission");
  }, [connect]);

  const mute = useCallback((on: boolean) => {
    line.current?.microphone?.getAudioTracks().forEach((track) => (track.enabled = !on));
    setMuted(on);
  }, []);

  // Going to another page ends it. What was said is saved all the same. While developing, a reload of the code takes the page
  // away and puts it back at once, and that is not leaving.
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
      window.setTimeout(() => {
        const mine = line.current;
        if (here.current || !mine) return;
        line.current = null;
        hangUp(mine);
      });
    };
  }, [hangUp]);

  return { state, speaking, stage, words, muted, help, level, start, connect, end, mute };
}
