"use client";

import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { MicIcon, PlayIcon, StopIcon } from "@/components/icons";
import { SignIn } from "@/components/SignIn";
import { VoiceShape } from "@/components/VoiceShape";
import { auth, read } from "@/lib/client/session";
import { useClip } from "@/lib/client/use-clip";
import { useTalk, type TalkState } from "@/lib/client/use-talk";
import { dayLabel, timeLabel } from "@/lib/client/when";
import type { Turn, VoiceId } from "@/lib/types";

const states: TalkState[] = ["idle", "permission", "denied", "listening", "thinking", "replying", "limit", "offline", "failed", "slow"];

const composer: Record<TalkState, string> = {
  idle: "Tap to talk",
  permission: "Tap to talk",
  denied: "The microphone is off. Allow it in your browser settings, then tap to try again.",
  listening: "Tap when you are done",
  thinking: "",
  replying: "",
  limit: "That’s enough for today. You can talk again tomorrow.",
  offline: "No connection. Your clip is kept.",
  failed: "That did not go through. Tap to try again.",
  slow: "That took too long. Tap to try again.",
};

const SAVE_OFFERED = "lilt-save-offered";

export function TalkApp() {
  const params = useSearchParams();
  const id = params.get("id");
  const opened = id && id !== "new" ? id : null;
  // For looking at a screen from /screens while developing.
  const forced = process.env.NODE_ENV === "development" ? params.get("state") : null;

  const [turns, setTurns] = useState<Turn[]>([]);
  const [loadFailed, setLoadFailed] = useState(false);
  const [voice, setVoice] = useState<VoiceId>("calm");
  const [offerSave, setOfferSave] = useState(forced === "save");
  const conversation = useRef<string | null>(null);
  const newest = useRef<HTMLDivElement>(null);
  const clip = useClip();

  const talk = useTalk({
    initial: states.find((state) => state === forced) ?? "idle",
    voice,
    conversationId: () => (conversation.current ??= crypto.randomUUID()),
    onSaved(turn) {
      if (turn.conversationId !== conversation.current) return;
      setTurns((list) => (list.some((item) => item.id === turn.id) ? list : [...list, turn]));
      window.history.replaceState(null, "", `/talk?id=${turn.conversationId}`);
    },
  });
  const { state, reset } = talk;

  useEffect(() => {
    if (opened && opened === conversation.current) return; // The talk already on screen.
    const first = conversation.current === null && !opened;
    conversation.current = opened;
    if (!first) reset();
    setTurns([]);
    setLoadFailed(false);
    if (!opened) return;
    let active = true;
    read<Turn[]>(`turns?conversation=${opened}`)
      .then((list) => active && setTurns((already) => [...(list ?? []), ...already]))
      .catch(() => active && setLoadFailed(true));
    return () => {
      active = false;
    };
  }, [opened, reset]);

  useEffect(() => {
    read<{ voice: VoiceId }>("me").then((me) => me && setVoice(me.voice)).catch(() => {});
  }, []);

  // Offered once, after the first talk, when Lilt has finished speaking.
  const quiet = state === "idle" && turns.length > 0;
  useEffect(() => {
    if (!quiet || opened === null || localStorage.getItem(SAVE_OFFERED)) return;
    auth()
      .getSession()
      .then(({ data }) => {
        if (!data.session?.user.is_anonymous) return;
        localStorage.setItem(SAVE_OFFERED, "yes");
        setOfferSave(true);
      });
  }, [quiet, opened]);

  useEffect(() => {
    newest.current?.scrollIntoView({ block: "end" });
  }, [turns.length, state]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      setOfferSave(false);
      if (state === "permission") reset();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [reset, state]);

  const mode = state === "listening" || state === "thinking" || state === "replying" ? state : null;
  const resting = state === "thinking" || state === "limit";

  function onMic() {
    clip.stop();
    void talk.tap();
  }

  return (
    <main className="column talk">
      <h1 className="sr-only">Talk</h1>
      <div className="chat">
        {loadFailed ? (
          <p className="chat-empty">That conversation did not load. Check your connection and open it again.</p>
        ) : turns.length === 0 ? (
          opened ? null : <p className="chat-empty">Say anything. Lilt hears how you sound.</p>
        ) : (
          turns.map((turn, index) => {
            const day = dayLabel(turn.createdAt);
            const newDay = index === 0 || day !== dayLabel(turns[index - 1].createdAt);
            return (
              <div className="turn" key={turn.id} ref={index === turns.length - 1 ? newest : undefined}>
                {newDay ? (
                  <p className="chat-day">
                    {day} · {timeLabel(turn.createdAt)}
                  </p>
                ) : null}
                <div className="bubble you-bubble">
                  <button
                    className="play play-on-light"
                    type="button"
                    aria-pressed={clip.playing?.key === turn.id}
                    aria-label={`Play what you said at ${timeLabel(turn.createdAt)}`}
                    disabled={mode !== null}
                    onClick={() => void clip.toggle(turn.id, turn.id, "")}
                  >
                    {clip.playing?.key === turn.id && !clip.playing.failed ? <StopIcon /> : <PlayIcon />}
                  </button>
                  <p>{turn.transcript}</p>
                </div>
                {clip.playing?.key === turn.id && clip.playing.failed ? (
                  <p className="clip-problem" role="status">
                    That clip did not play. Tap to try again.
                  </p>
                ) : null}
                <p className="lilt-line">{turn.reply}</p>
                {turn.crisis ? <Help /> : null}
              </div>
            );
          })
        )}
        {mode ? (
          <div className="listen-stage">
            <VoiceShape mode={mode} level={talk.level} />
          </div>
        ) : null}
      </div>
      <div className="composer">
        <div className="composer-bar">
          <p className="composer-copy" aria-live="polite">
            {composer[state]}
          </p>
          <button
            className="voice-btn"
            type="button"
            onClick={onMic}
            disabled={resting}
            data-dim={resting || state === "replying" ? "true" : "false"}
            aria-label={state === "listening" ? "Stop and send" : state === "replying" ? "Interrupt and talk" : "Talk"}
          >
            {state === "listening" ? <StopIcon /> : <MicIcon />}
          </button>
        </div>
      </div>

      {state === "permission" ? (
        <div className="sheet-layer">
          <button className="sheet-backdrop" type="button" aria-label="Close" onClick={() => reset()} />
          <section className="sheet sheet-short" role="dialog" aria-modal="true" aria-labelledby="mic-title">
            <h2 id="mic-title">Hear you</h2>
            <p>Lilt needs the microphone so it can hear how you sound, not only what you say.</p>
            <p>Lilt is an AI, and so is its voice. Your clips are sent to OpenAI to be heard, and saved so you can play them back.</p>
            <button className="ink-button" type="button" onClick={() => void talk.listen()}>
              Allow the microphone
            </button>
            <button className="text-button" type="button" onClick={() => reset()}>
              Not now
            </button>
          </section>
        </div>
      ) : offerSave ? (
        <div className="sheet-layer">
          <button className="sheet-backdrop" type="button" aria-label="Close" onClick={() => setOfferSave(false)} />
          <section className="sheet sheet-short" role="dialog" aria-modal="true" aria-labelledby="save-title">
            <h2 id="save-title">Save your conversations</h2>
            <p>So you can hear them again on any phone, and so your patterns have somewhere to live. You can delete them any time.</p>
            <SignIn onDone={() => setOfferSave(false)} />
            <button className="text-button" type="button" onClick={() => setOfferSave(false)}>
              Not now
            </button>
          </section>
        </div>
      ) : null}
    </main>
  );
}

function Help() {
  return (
    <p className="help">
      In the US or Canada, <a href="tel:988">call 988</a> or <a href="sms:988">text 988</a>, any time. Anywhere else,{" "}
      <a href="https://findahelpline.com" target="_blank" rel="noreferrer">
        find a line near you
      </a>
      . If you are in danger now, call your local emergency number.
    </p>
  );
}
