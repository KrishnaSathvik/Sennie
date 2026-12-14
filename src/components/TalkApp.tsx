"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Camera } from "@/components/Camera";
import { Help, HelpLink } from "@/components/Help";
import { AddSheet, Preview, TypeBar } from "@/components/Composer";
import { LockIcon, MicIcon, PlusIcon, StopIcon, TypeIcon } from "@/components/icons";
import { Ring, type RingMode } from "@/components/Ring";
import { Confirm, Sheet } from "@/components/Sheet";
import { Shell } from "@/components/Shell";
import { SignIn } from "@/components/SignIn";
import { TurnView } from "@/components/TurnView";
import { LIMITS, type Draft } from "@/lib/client/media-file";
import { hush } from "@/lib/client/band";
import { usePlayer } from "@/lib/client/player";
import { auth, consent, read } from "@/lib/client/session";
import { TableContext, useMaking, withChange, withMade, type Table } from "@/lib/client/use-made";
import { useTalk, type Stage, type TalkState, type Word } from "@/lib/client/use-talk";
import { clock, dayLabel } from "@/lib/client/when";
import { heardPart, notThere } from "@/lib/reply-stream";
import type { Me, Turn, TurnRequest, VoiceId } from "@/lib/types";

const STATES: TalkState[] = ["idle", "permission", "denied", "listening", "thinking", "replying", "limit", "offline", "failed", "slow", "refused"];

const PROBLEMS: Partial<Record<TalkState, [string, string]>> = {
  denied: ["The microphone is off", "Allow it in your browser’s settings, then tap the mic. You can also type."],
  offline: ["No connection", "What you sent is kept. It goes again when you’re back."],
  slow: ["That took too long", "What you sent is kept. Tap to try again."],
  failed: ["That did not go through", "What you sent is kept. Tap to try again."],
  refused: ["I can’t take that one", "It is too long or the file is damaged. Sound can be 5 minutes, video one minute."],
  limit: ["That’s enough for today", "You can talk again tomorrow."],
};

const STAGES: Record<Exclude<Stage["name"], "uploading">, string> = {
  reading: "Reading",
  listening: "Listening back",
  looking: "Looking closely",
  researching: "Looking it up",
  opening: "Reading the page",
  recalling: "Looking back",
  comparing: "Comparing with last time",
  measuring: "Measuring",
  thinking: "Thinking it through",
  heard: "I heard",
  noticed: "I noticed",
};

const SAVE_OFFERED = "lilt-save-offered";

export function TalkApp() {
  const params = useSearchParams();
  const opened = params.get("id");
  // For looking at a screen from /screens while developing.
  const forced = process.env.NODE_ENV === "development" ? params.get("state") : null;

  const [turns, setTurns] = useState<Turn[]>([]);
  const [loadFailed, setLoadFailed] = useState(false);
  const [voice, setVoice] = useState<VoiceId>("calm");
  const [hidden, setHidden] = useState(forced === "private");
  const [original, setOriginal] = useState(false);
  const [text, setText] = useState("");
  const [media, setMedia] = useState<Draft[]>([]);
  const [typing, setTyping] = useState(false);
  const [sheet, setSheet] = useState<"add" | "photo" | "video" | "save" | "switch" | null>(forced === "save" ? "save" : null);
  const conversation = useRef<string | null>(null);
  // Replies they spoke over. A private talk sends only the part that was heard, other talks say where it stopped.
  const cuts = useRef(new Map<string, number>());
  const cut = useRef<TurnRequest["cut"]>(undefined);
  const thread = useRef<HTMLDivElement>(null);
  const { keep, stop } = usePlayer();

  function add(drafts: Draft[]) {
    drafts.forEach((item) => keep(item.id, item.url));
    setMedia((list) => [...list, ...drafts]);
    setSheet(null);
  }

  const { making, make } = useMaking((turnId, made) => setTurns((list) => withMade(list, turnId, made)));
  /** What a private talk sends along, because the server kept none of it. */
  const before = () => ({
    earlier: turns.slice(-6).map((turn) => ({ you: [turn.request, turn.transcript].filter(Boolean).join("\n").slice(0, 4000), lilt: heardPart(turn.reply, cuts.current.get(turn.id) ?? null).slice(0, 1800) + (turn.making ? notThere(making[turn.id] === "working" ? "working" : "missing") : "") })),
    made: newest(turns).slice(0, 3).map(({ data: _, ...item }) => item),
  });
  function start(turn: Turn) {
    if (!turn.making) return;
    const here = before();
    const you = [turn.request, turn.transcript].filter(Boolean).join("\n").slice(0, 4000);
    void make(turn.id, hidden ? { brief: turn.making, earlier: [...here.earlier.slice(-5), { you, lilt: turn.reply.slice(0, 2000) }], made: here.made } : undefined);
  }

  const talk = useTalk({
    initial: STATES.find((state) => state === forced) ?? "idle",
    voice,
    original,
    about: () => ({
      conversationId: (conversation.current ??= crypto.randomUUID()),
      private: hidden,
      ...(hidden ? before() : {}),
      cut: hidden ? undefined : cut.current,
    }),
    onCut(next) {
      cut.current = next;
      cuts.current.set(next.turn, next.words);
    },
    onSaved(turn, sent) {
      if (turn.conversationId !== conversation.current) return;
      sent.forEach((item) => keep(item.id, item.url));
      setTurns((list) => {
        if (list.some((item) => item.id === turn.id)) return list;
        const { adjusted, tried } = turn;
        const set = adjusted ? withChange(list, adjusted.id, { state: adjusted.state }) : list;
        const tries = tried && set.flatMap((each) => each.made).find((item) => item.id === tried.id)?.tries;
        return [...(tried && tries ? withChange(set, tried.id, { used: true, tries: [...tries, tried.result] }) : set), turn];
      });
      start(turn);
      if (!hidden) window.history.replaceState(null, "", `/talk?id=${turn.conversationId}`);
    },
    onReturned(message) {
      setText(message.text);
      add(message.media);
      setTyping(message.media.length === 0);
    },
  });
  const { state, reset } = talk;

  const fresh = useCallback(() => {
    conversation.current = null;
    cut.current = undefined;
    reset();
    stop();
    hush();
    setTurns([]);
    setLoadFailed(false);
    setText("");
    setMedia([]);
    setTyping(false);
  }, [reset, stop]);

  const last = useRef(opened);
  useEffect(() => {
    const was = last.current;
    last.current = opened;
    if (!opened) {
      if (was) fresh(); // Without this, going back would leave the old talk on screen.
      return;
    }
    if (opened === conversation.current) return; // Just saved, and already on screen.
    fresh();
    conversation.current = opened;
    setHidden(false);
    let active = true;
    read<Turn[]>(`turns?conversation=${opened}`)
      .then((list) => active && setTurns((already) => [...(list ?? []).filter((turn) => !already.some((item) => item.id === turn.id)), ...already]))
      .catch(() => active && setLoadFailed(true));
    return () => {
      active = false;
      conversation.current = null;
    };
  }, [opened, fresh]);

  useEffect(() => {
    read<Me>("me").then((me) => me && setVoice(me.voice)).catch(() => {});
  }, []);

  // Offered once, after the first talk, when Lilt has finished speaking. Never over the help numbers.
  const quiet = state === "idle" && turns.length > 0 && !turns.some((turn) => turn.crisis);
  useEffect(() => {
    if (!quiet || opened === null || localStorage.getItem(SAVE_OFFERED)) return;
    auth()
      .getSession()
      .then(({ data }) => {
        if (!data.session?.user.is_anonymous) return;
        localStorage.setItem(SAVE_OFFERED, "yes");
        setSheet("save");
      });
  }, [quiet, opened]);

  useEffect(() => {
    const box = thread.current;
    if (state !== "idle" || !box) return;
    const end = () => box.scrollTo({ top: box.scrollHeight });
    end();
    // Pictures and video take their height once they load. Stay at the end until the person moves.
    const grown = new ResizeObserver(end);
    if (box.firstElementChild) grown.observe(box.firstElementChild);
    const stop = () => grown.disconnect();
    const moves = ["wheel", "touchstart", "pointerdown", "keydown"] as const;
    moves.forEach((name) => box.addEventListener(name, stop, { passive: true, once: true }));
    return () => {
      stop();
      moves.forEach((name) => box.removeEventListener(name, stop));
    };
  }, [turns.length, state]);

  const { submit } = talk;
  const table = useMemo<Table>(
    () => ({
      hidden,
      versions: (root) => turns.flatMap((turn) => turn.made.filter((item) => item.root === root)),
      change: (id, next) => setTurns((list) => withChange(list, id, next)),
      onTry(id, draft) {
        keep(draft.id, draft.url);
        void submit({ text: "", media: [draft], spoken: true, practice: id });
      },
    }),
    [hidden, keep, submit, turns],
  );

  const problem = PROBLEMS[state];
  const busy = state === "listening" || state === "thinking" || state === "replying";
  const empty = turns.length === 0;
  const preparing = media.length > 0 && !busy && !problem;
  const writing = typing && !busy && !preparing;
  // Only what they said last. Once a talk has moved on from danger, something else going wrong does not bring it back.
  const danger = talk.help ?? (problem ? turns.at(-1) : undefined);
  const inDanger = danger?.danger && (state === "thinking" || state === "replying" || problem) ? { danger: danger.danger, country: danger.country } : null;
  const mode: RingMode = busy ? state : problem ? "problem" : empty ? "idle" : "chat";
  const resting = state === "thinking" || state === "limit";

  function send() {
    const message = { text: text.trim(), media };
    setText("");
    setMedia([]);
    setTyping(false);
    void talk.submit(message);
  }

  // Whether a talk is kept never changes halfway. With something said or waiting, switching starts another talk, after asking.
  const unsent = state === "offline" || state === "slow" || state === "failed";
  const begun = !empty || unsent || (opened !== null && !loadFailed);
  function choose(next: boolean) {
    if (next === hidden) return;
    if (begun) return setSheet("switch");
    conversation.current = null;
    setHidden(next);
  }
  function change() {
    setSheet(null);
    last.current = null; // Or leaving the address of the old talk would clear what they were writing.
    fresh();
    // What was written but not sent belongs to them, so it comes along.
    setText(text);
    setMedia(media);
    setTyping(typing);
    setHidden(!hidden);
    if (opened) window.history.replaceState(null, "", "/talk");
  }

  return (
    <Shell
      onNew={fresh}
      middle={
        <div className="seg privacy" role="group" aria-label="Keep this talk?">
          <button type="button" aria-pressed={!hidden} disabled={busy} onClick={() => choose(false)}>
            Normal
          </button>
          <button type="button" aria-pressed={hidden} disabled={busy} onClick={() => choose(true)}>
            <LockIcon /> Private
          </button>
        </div>
      }
    >
      <main className="talk">
        <h1 className="sr">Talk</h1>
        <div style={{ visibility: preparing ? "hidden" : undefined }}>
        {loadFailed ? (
          <div className="opener">
            <p className="say">That talk did not load.</p>
            <p>Check your connection and open it again.</p>
          </div>
        ) : !busy && !problem && !empty ? (
          <div className="thread" ref={thread} tabIndex={-1}>
            <div>
              <TableContext value={table}>
              {turns.map((turn, index) => {
                const day = dayLabel(turn.createdAt);
                return (
                  <div key={turn.id}>
                    {index === 0 || day !== dayLabel(turns[index - 1].createdAt) ? <p className="day">{day}</p> : null}
                    <TurnView
                      turn={turn}
                      hidden={hidden}
                      making={making[turn.id]}
                      onMake={() => start(turn)}
                      onChange={(next) => setTurns((list) => list.map((item) => (item.id === next.id ? next : item)))}
                      onDelete={(gone) => setTurns((list) => list.filter((item) => item.id !== gone))}
                    />
                  </div>
                );
              })}
              </TableContext>
            </div>
          </div>
        ) : !busy && !problem && !opened ? (
          <Opener hidden={hidden} />
        ) : null}

        {preparing || (writing && mode === "chat") ? null : <Ring mode={mode} level={talk.level} />}
        <button
          className="tap"
          type="button"
          hidden={writing}
          data-dim={state === "replying"}
          aria-disabled={resting}
          aria-label={state === "listening" ? "Stop and send" : state === "replying" ? "Jump in" : state === "thinking" ? "Lilt is thinking" : state === "limit" ? "Resting until tomorrow" : problem && state !== "denied" ? "Try again" : "Talk"}
          onClick={() => {
            stop();
            hush();
            void talk.tap();
          }}
        >
          {state === "listening" ? <StopIcon /> : <MicIcon />}
        </button>

        {state === "thinking" ? (
          <div className="live" role="status">
            <p className="stage-name">{talk.stage.name === "uploading" ? `Sending${talk.stage.share > 0 ? ` ${Math.round(talk.stage.share * 100)}%` : ""}` : STAGES[talk.stage.name]}</p>
            <ul className="notes">
              {talk.notes.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          </div>
        ) : null}
        {state === "replying" ? (
          <div className="live" data-help={inDanger !== null}>
            <Caption words={talk.words} clock={talk.clock} />
          </div>
        ) : null}

        {inDanger ? (
          <div className="help-now">
            <Help {...inDanger} />
          </div>
        ) : null}

        {state === "listening" ? (
          <div className="hint">
            <Timer />
            <span role="status">{talk.micNote ?? (original ? "Keeping the original sound. Tap when you’re done" : "Tap when you’re done")}</span>
          </div>
        ) : (
          <div className="hint" role="status">
            {problem ? (
              <>
                <b>{problem[0]}</b>
                <span>{problem[1]}</span>
                {state !== "denied" && !inDanger ? <HelpLink className="help-link" /> : null}
              </>
            ) : state === "replying" ? (
              <span>Tap to jump in</span>
            ) : empty && !busy && !writing ? (
              <b>{original ? "Tap to record, original sound" : "Tap to talk"}</b>
            ) : null}
          </div>
        )}

        <div className="dock" hidden={writing}>
          {state === "listening" ? (
            <button type="button" onClick={() => reset()}>
              Discard
            </button>
          ) : state === "thinking" ? (
            <button type="button" onClick={() => void talk.cancel()}>
              Cancel
            </button>
          ) : state === "offline" || state === "slow" || state === "failed" ? (
            <button type="button" onClick={() => reset()}>
              Discard
            </button>
          ) : state === "limit" || state === "refused" ? (
            <button type="button" onClick={() => reset()}>
              Close
            </button>
          ) : state === "replying" ? null : (
            <>
              <button type="button" onClick={() => setSheet("add")}>
                <PlusIcon /> Add
              </button>
              <button type="button" onClick={() => setTyping(true)}>
                <TypeIcon /> Type
              </button>
            </>
          )}
        </div>
        </div>

        {preparing ? (
          <Preview text={text} media={media} onText={setText} onRemove={(gone) => setMedia((list) => list.filter((item) => item.id !== gone))} onAdd={() => setSheet("add")} onSend={send} />
        ) : writing ? (
          <TypeBar text={text} onText={setText} onAdd={() => setSheet("add")} onSend={send} onClose={() => setTyping(false)} />
        ) : null}
      </main>

      {state === "permission" ? (
        <Sheet title="Let Lilt hear you" onClose={() => reset()}>
          <p>It needs the microphone to hear how you sound, not only what you say.</p>
          <p>Lilt is an AI, and so is its voice. Your recordings go to OpenAI to be understood, and are kept so you can play them back. In a private talk they are not kept.</p>
          <button
            className="btn"
            type="button"
            onClick={() => {
              consent("microphone", true);
              void talk.listen();
            }}
          >
            Allow the microphone
          </button>
          <button
            className="btn quiet"
            type="button"
            onClick={() => {
              reset();
              setTyping(true);
            }}
          >
            Type instead
          </button>
        </Sheet>
      ) : sheet === "add" ? (
        <AddSheet
          room={LIMITS.attachments - media.length}
          original={original}
          onOriginal={setOriginal}
          onCamera={setSheet}
          onFiles={(drafts) => {
            add(drafts);
            if (problem) reset();
          }}
          onClose={() => setSheet(null)}
        />
      ) : sheet === "photo" || sheet === "video" ? (
        <Camera
          photo={sheet === "photo"}
          original={original}
          onDone={(draft) => {
            add([draft]);
            if (problem) reset();
          }}
          onClose={() => setSheet(null)}
        />
      ) : sheet === "switch" ? (
        <Confirm
          title={hidden ? "Start a normal talk?" : "Start a private talk?"}
          text={[
            turns.length === 0 && !opened ? "" : hidden ? "This private talk ends here, and can’t be opened again." : "This talk stays as it is, in your talks.",
            unsent ? "What did not go through is deleted." : "",
            hidden ? "The new one is kept in your history." : "The new one is not kept in your history, memory or Patterns.",
          ].filter(Boolean).join(" ")}
          yes={hidden ? "Start a normal talk" : "Start a private talk"}
          no="Stay here"
          busy={false}
          problem=""
          onYes={change}
          onClose={() => setSheet(null)}
        />
      ) : sheet === "save" ? (
        <Sheet title="Keep this talk" onClose={() => setSheet(null)}>
          <p>Add your email and your talks follow you to any phone. We send a code, no password.</p>
          <SignIn onDone={() => setSheet(null)} />
          <button className="btn quiet" type="button" onClick={() => setSheet(null)}>
            Not now
          </button>
        </Sheet>
      ) : null}
    </Shell>
  );
}

/** The latest version of each thing Lilt made in this talk, newest first. */
function newest(turns: Turn[]) {
  const found = new Map<string, Turn["made"][number]>();
  for (const item of turns.flatMap((turn) => turn.made)) if ((found.get(item.root)?.version ?? 0) <= item.version) found.set(item.root, item);
  return [...found.values()].reverse();
}

/** The same for everyone: someone else may be looking at the screen, so nothing from before shows here. */
function Opener({ hidden }: { hidden: boolean }) {
  return (
    <div className="opener">
      <p className="say">What’s on your mind today?</p>
      <p>Talk, play, show me something, or let’s create something together.</p>
      {/* Both notes take their room, so nothing moves when switching. */}
      <div className="fine" role="status">
        <p data-off={hidden}>
          Your conversation history and memory preferences are in <Link href="/settings">Settings</Link>.
        </p>
        <p data-off={!hidden}>
          Not kept in your history, memory or Patterns. If a reply fails, its recording can stay for about a day so you can retry. AI providers still process what you share. <Link href="/privacy">Privacy policy</Link>
        </p>
      </div>
    </div>
  );
}

function Timer() {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const started = performance.now();
    const timer = window.setInterval(() => setSeconds((performance.now() - started) / 1000), 250);
    return () => window.clearInterval(timer);
  }, []);
  const left = LIMITS.audioSeconds - seconds;
  return (
    <b className="time" role="timer">
      {left < 60 ? `${clock(Math.max(0, left))} left` : clock(seconds)}
    </b>
  );
}

/** Each word lights up as it is said. Long replies move up to keep the current line in view. */
function Caption({ words, clock: now }: { words: Word[]; clock: React.RefObject<() => number> }) {
  const line = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    let frame = 0;
    let shown = -1;
    const draw = () => {
      const time = now.current();
      const spoken = words.findLastIndex((word) => word.at <= time);
      if (spoken !== shown && line.current) {
        shown = spoken;
        const items = [...line.current.children] as HTMLElement[];
        items.forEach((item, index) => item.classList.toggle("on", index <= spoken));
        const height = line.current.parentElement!.clientHeight;
        const at = items[Math.max(0, spoken)];
        const hiddenPart = at ? at.offsetTop + at.offsetHeight * 2 - height : 0;
        line.current.style.transform = `translateY(${-Math.max(0, hiddenPart)}px)`;
      }
      frame = requestAnimationFrame(draw);
    };
    draw();
    return () => cancelAnimationFrame(frame);
  }, [words, now]);
  return (
    <p className="caption" ref={line} aria-hidden="true">
      {words.map((word, index) => (
        <i key={index}>{word.text} </i>
      ))}
    </p>
  );
}
