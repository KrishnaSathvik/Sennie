"use client";

import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Camera } from "@/components/Camera";
import { Clip } from "@/components/Clip";
import { Help, HelpLink } from "@/components/Help";
import { AddSheet, ChatBar, countOf, Tray } from "@/components/Composer";
import { BackIcon, ChatIcon, CloseIcon, DownIcon, LockIcon, MicIcon, MuteIcon, OpenLockIcon, PlusIcon, SpeakIcon, StopIcon, TypeIcon } from "@/components/icons";
import { PrivateSheet } from "@/components/PrivacyNotes";
import { Ring, type RingMode } from "@/components/Ring";
import { Confirm, Sheet } from "@/components/Sheet";
import { Shell } from "@/components/Shell";
import { SignInSheet } from "@/components/SignIn";
import { Beside, Listen, Say, TurnView } from "@/components/TurnView";
import { endedByRefresh, endPrivate, filesLost, isEmpty, keepPrivate, load, NEW, noteDone, noteEnded, NOTHING, park, PRIVATE, privateNow, save, sentFrom, together, type Unsent } from "@/lib/client/drafts";
import { guard } from "@/lib/client/leaving";
import { LIMITS, type Draft } from "@/lib/client/media-file";
import { hush } from "@/lib/client/band";
import { micOpen, useMicOpen } from "@/lib/client/one-sound";
import { pickOlder, RECENT } from "@/lib/context";
import { usePlayer } from "@/lib/client/player";
import { auth, CHANGED, consent, read, settings } from "@/lib/client/session";
import { forgetSpoken, useSay } from "@/lib/client/spoken";
import { TableContext, useMaking, withChange, withMade, type Table } from "@/lib/client/use-made";
import { allowed, useTalk, type Mic, type OnItsWay, type Stage, type TalkState, type Word } from "@/lib/client/use-talk";
import { lastSound, lastView, rememberSound, rememberView, type Sound, type View } from "@/lib/client/view";
import { clock, dayLabel } from "@/lib/client/when";
import { heardPart, notThere } from "@/lib/reply-stream";
import type { Media, Turn, TurnRequest, VoiceId } from "@/lib/types";

const PROBLEMS: Partial<Record<TalkState, [string, string]>> = {
  offline: ["No connection", "What you sent is kept. It goes again when you’re back."],
  slow: ["That took too long", "What you sent is kept. Tap to try again."],
  failed: ["That did not go through", "What you sent is kept. Tap to try again."],
  refused: ["I can’t take that one", "It is too long or the file is damaged. Sound can be 5 minutes, video one minute."],
  limit: ["That’s enough for today", "You can talk again tomorrow. Until you close this page, what you made is kept here."],
};
const MIC_OFF: [string, string] = ["The microphone is off", "Allow it in your browser’s settings, then tap the mic. You can also type."];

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
const SETTLED_IN = 3; // Messages before saving is mentioned at all.

// For looking at a screen from /screens while developing.
const STATES: TalkState[] = ["thinking", "replying", "limit", "offline", "failed", "slow", "refused"];
const MICS: Record<string, Mic> = { listening: "on", permission: "permission", denied: "denied" };

const never = () => () => {};

/** Which conversation is open. Another one starts with a clean screen, and what was unfinished in the last one waits there. */
export function TalkApp() {
  const params = useSearchParams();
  const here = useSyncExternalStore(never, () => true, () => false); // Drafts and choices are in the browser, so nothing is drawn before it is there.
  const hidden = params.has("private");
  const id = hidden ? null : params.get("id");
  const place = hidden ? PRIVATE : (id ?? NEW);
  const [again, setAgain] = useState(0);
  const seen = useRef({ place, count: 0 });
  /** A new conversation gets its address with its first message. It is still the same one. */
  const adopted = useRef<string | null>(null);
  if (seen.current.place !== place) seen.current = { place, count: seen.current.count + (adopted.current === place ? 0 : 1) };
  if (!here) return null;
  return (
    <Talk
      key={`${seen.current.count}:${again}`}
      hidden={hidden}
      id={id}
      forced={process.env.NODE_ENV === "development" ? params.get("state") : null}
      onAdopt={(next) => {
        adopted.current = next;
        window.history.replaceState(null, "", `/talk?id=${next}`);
      }}
      onAgain={() => setAgain((count) => count + 1)}
    />
  );
}

type Sheets = "add" | "ask-photo" | "ask-video" | "photo" | "video" | "save" | "switch" | "private" | "end";

function Talk({ hidden, id, forced, onAdopt, onAgain }: { hidden: boolean; id: string | null; forced: string | null; onAdopt: (id: string) => void; onAgain: () => void }) {
  const kept = hidden ? privateNow() : null;
  const [turns, setTurns] = useState<Turn[]>(kept?.turns ?? []);
  const [loaded, setLoad] = useState<"waiting" | "done" | "failed">(id ? "waiting" : "done");
  const [voice, setVoice] = useState<VoiceId>("calm");
  const [original, setOriginal] = useState(false);
  const [view, setView] = useState<View>(lastView);
  const [sound, setSound] = useState<Sound>(lastSound);
  /** Looking at the messages without leaving Voice. */
  const [peek, setPeek] = useState(false);
  const [focus, setFocus] = useState(0);
  const [sheet, setSheet] = useState<Sheets | null>(forced === "save" ? "save" : null);
  const [replacing, setReplacing] = useState<string | null>(null);
  const [notice, setNotice] = useState(() => (hidden && endedByRefresh() ? "The page was closed or refreshed, which ended the private conversation you had. This is a new one, and still private." : ""));
  const [offered, setOffered] = useState(false);
  const [away, setAway] = useState(false);

  const conversation = useRef<string | null>(id ?? kept?.id ?? null);
  /** Where what is not sent yet waits. */
  const place = useRef(hidden ? PRIVATE : (id ?? NEW));
  /** It began on this screen. Until something of it is saved, it is not in the list. */
  const born = useRef(false);
  const ended = useRef(false);
  const [unsent, setUnsent] = useState<Unsent>(() => load(place.current));
  useEffect(() => {
    if (!ended.current) save(place.current, unsent);
  }, [unsent]);

  // Replies they spoke over. A private talk sends only the part that was heard, other talks say where it stopped.
  const cuts = useRef(kept?.cuts ?? new Map<string, number>());
  const cut = useRef<TurnRequest["cut"]>(undefined);
  /** What a private conversation showed, which only this page has. */
  const urls = useRef(kept?.urls ?? new Map<string, string>());
  const { keep, stop, link } = usePlayer();
  const hold = useCallback(
    (items: Draft[]) =>
      items.forEach((item) => {
        keep(item.id, item.url);
        if (hidden) urls.current.set(item.id, item.url);
      }),
    [hidden, keep],
  );
  useEffect(() => noteEnded(), []);
  useEffect(() => {
    urls.current.forEach((url, name) => keep(name, url));
    hold(load(place.current).media);
  }, [hold, keep]);
  const [lost] = useState(() => filesLost(place.current)); // Before the first save forgets it.
  useEffect(() => {
    if (lost > 0) setNotice(`${lost === 1 ? "The file you added was" : `The ${lost} files you added were`} not kept when the page reloaded. Add ${lost === 1 ? "it" : "them"} again to send ${lost === 1 ? "it" : "them"}.`);
  }, [lost]);

  function add(drafts: Draft[]) {
    hold(drafts);
    setUnsent((now) => ({ ...now, media: [...now.media.filter((item) => item.id !== replacing), ...drafts] }));
    setReplacing(null);
    setNotice("");
    setSheet(null);
  }
  const remove = (gone: string) => setUnsent((now) => ({ ...now, media: now.media.filter((item) => item.id !== gone), look: now.look.filter((item) => item.id !== gone) }));

  const { making, make } = useMaking((turnId, made) => setTurns((list) => withMade(list, turnId, made)));
  /** What a private talk sends along, because the server kept none of it. */
  const said = (turn: Turn) => ({ you: [turn.request, turn.transcript].filter(Boolean).join("\n"), lilt: heardPart(turn.reply, cuts.current.get(turn.id) ?? null) });
  const before = (text = "") => ({
    // Older ones that still matter, picked here from the screen: the server has none of them. Nothing about danger.
    before: pickOlder(
      turns.slice(0, -RECENT).filter((turn) => !turn.crisis && !turn.danger).map((turn) => ({ id: turn.id, ...said(turn) })),
      [text, ...turns.slice(-2).map((turn) => said(turn).you), turns.at(-1)?.reply ?? ""].join(" "),
    ).map(({ you, lilt }) => ({ you, lilt })),
    earlier: turns.slice(-RECENT).map((turn) => ({ you: [turn.request, turn.transcript].filter(Boolean).join("\n").slice(0, 4000), lilt: heardPart(turn.reply, cuts.current.get(turn.id) ?? null).slice(0, 1800) + (turn.making ? notThere(making[turn.id] === "working" ? "working" : "missing") : "") })),
    made: newest(turns).slice(0, 3).map(({ data: _, ...item }) => item),
  });
  function start(turn: Turn) {
    if (!turn.making) return;
    const here = before();
    const you = [turn.request, turn.transcript].filter(Boolean).join("\n").slice(0, 4000);
    void make(turn.id, hidden ? { brief: turn.making, earlier: [...here.earlier.slice(-5), { you, lilt: turn.reply.slice(0, 2000) }], made: here.made } : undefined);
  }

  /** Set when the recording began: whether it waits to be sent. */
  const waits = useRef(false);
  const talk = useTalk({
    initial: { state: STATES.find((name) => name === forced) ?? "idle", mic: MICS[forced ?? ""] ?? "off" },
    voice,
    original,
    about: (text) => ({
      conversationId: (conversation.current ??= crypto.randomUUID()),
      private: hidden,
      speak: sound[view],
      ...(hidden ? before(text) : {}),
      cut: hidden ? undefined : cut.current,
    }),
    onCut(next) {
      cut.current = next;
      cuts.current.set(next.turn, next.words);
    },
    onRecorded(draft) {
      if (view === "chat" || waits.current || !isEmpty(unsent) || talk.waiting) return add([draft]);
      hold([draft]);
      send({ ...NOTHING, media: [draft] });
    },
    onSaved(turn, sent) {
      if (turn.conversationId !== conversation.current) return;
      hold(sent);
      setTurns((list) => {
        if (list.some((item) => item.id === turn.id)) return list;
        const { adjusted, tried } = turn;
        const set = adjusted ? withChange(list, adjusted.id, { state: adjusted.state }) : list;
        const tries = tried && set.flatMap((each) => each.made).find((item) => item.id === tried.id)?.tries;
        return [...(tried && tries ? withChange(set, tried.id, { used: true, tries: [...tries, tried.result] }) : set), turn];
      });
      start(turn);
    },
    onReturned(message, why, missing) {
      hold(message.media);
      setUnsent((now) => together(message, now));
      const files = missing > 0 && why !== "refused" ? " Its files could not be kept through the refresh, so add them again." : "";
      setNotice(why === "lost" ? `Your last message did not go through, so it’s back here.${files}` : files.trim());
    },
    onParked(message) {
      if (ended.current) return;
      park(place.current !== PRIVATE && born.current && shown.current === 0 ? NEW : place.current, message);
    },
  });
  const { state, mic, recover } = talk;
  const shown = useRef(turns.length);
  useEffect(() => {
    shown.current = turns.length;
    if (hidden && turns.length > 0 && !ended.current) keepPrivate({ id: conversation.current!, turns, cuts: cuts.current, urls: urls.current });
  }, [hidden, turns]);

  // A conversation that never got its first reply is not in the list, so what was being written for it goes to the next new one.
  useEffect(
    () => () => {
      const from = place.current;
      if (!born.current || shown.current > 0 || from === PRIVATE || sentFrom(from)) return;
      const left = load(from);
      save(from, NOTHING);
      if (!isEmpty(left)) park(NEW, { ...left, look: [], tries: {} });
    },
    [],
  );

  useEffect(() => {
    if (!id || born.current) return;
    let active = true;
    read<Turn[]>(`turns?conversation=${id}`)
      .then((list) => {
        if (!active) return;
        setTurns((already) => [...(list ?? []).filter((turn) => !already.some((item) => item.id === turn.id)), ...already]);
        setLoad("done");
        // Refreshed or left while Lilt was answering. The reply may be here already, or still on its way.
        const left = sentFrom(id);
        if (!left) return;
        if (list?.some((turn) => turn.id === left.id)) noteDone(id, left.id);
        else void recover(left);
      })
      .catch(() => active && setLoad("failed"));
    return () => void (active = false);
  }, [id, recover]);

  useEffect(() => {
    settings().then((me) => setVoice(me.voice)).catch(() => {});
  }, []);

  // A line at the end of the conversation, never a dialog, once there is something worth keeping. Not beside the help numbers, and not again after a no.
  const settled = !hidden && turns.length >= SETTLED_IN && !turns.some((turn) => turn.crisis || turn.danger);
  useEffect(() => {
    let active = true;
    const look = () =>
      auth()
        .getSession()
        .then(({ data }) => active && setOffered(settled && !!data.session?.user.is_anonymous && !localStorage.getItem(SAVE_OFFERED)));
    void look();
    window.addEventListener(CHANGED, look);
    return () => {
      active = false;
      window.removeEventListener(CHANGED, look);
    };
  }, [settled]);
  function answered() {
    localStorage.setItem(SAVE_OFFERED, "yes");
    setOffered(false);
  }

  const { saying, say, stop: stopSaying } = useSay(hidden);
  const recordingElsewhere = useMicOpen() && mic !== "on";
  const reading = view === "chat" || peek; // The messages are on the screen.

  const problem = mic === "denied" ? MIC_OFF : PROBLEMS[state];
  const stuck = state === "offline" || state === "slow" || state === "failed";
  const listening = mic === "on";
  const busy = listening || state === "thinking" || (state === "replying" && talk.waiting !== null);
  const empty = turns.length === 0 && !talk.waiting;
  const last = turns.at(-1);
  const count = countOf(unsent);
  const staged = !isEmpty(unsent);
  const ready = unsent.text.trim() !== "" || unsent.media.length > 0;

  const blocked = !staged
    ? null
    : stuck
      ? "Try the last message again, or take it back, before sending this."
      : talk.waiting
        ? "You can send this once Lilt has answered."
        : count > LIMITS.attachments
          ? `That’s ${count} things. Up to ${LIMITS.attachments} fit in one message.`
          : !ready
            ? "Say or write what you want to know about it."
            : null;

  // What they said last, while it is being answered or could not be. In Voice it stays until the talk moves on.
  const danger = talk.help ?? (problem || (view === "voice" && !peek) ? last : undefined);
  const resting = !listening && state === "idle";
  const inDanger = danger?.danger && (state !== "idle" || problem || (resting && !reading)) ? { danger: danger.danger, country: danger.country } : null;

  function quiet() {
    stop();
    stopSaying();
    hush();
  }

  const follow = useRef<"end" | "latest" | null>("end");
  function send(message: Unsent = unsent) {
    if (!reading) talk.cutIn(); // Where the messages are on the screen, they could read all of it.
    quiet();
    setNotice("");
    if (!hidden && !conversation.current) {
      born.current = true;
      conversation.current = crypto.randomUUID();
      save(place.current, NOTHING);
      place.current = conversation.current;
      onAdopt(conversation.current);
    }
    setUnsent(message === unsent ? NOTHING : (now) => now);
    follow.current = "latest";
    void talk.submit(message);
  }

  function tapMic() {
    if (!listening) waits.current = view === "chat" || staged;
    if (view === "voice" && stuck && mic !== "denied" && !listening) return void talk.retry();
    quiet();
    void talk.tapMic(view === "voice" && state === "replying");
  }
  function choose(next: View) {
    if (next === view && !peek) return;
    rememberView(next);
    setView(next);
    setPeek(false);
    if (next === "voice" && peek) hush();
  }
  function write() {
    choose("chat");
    setFocus((times) => times + 1);
  }
  function speakOrNot() {
    const next = { ...sound, [view]: !sound[view] };
    setSound(next);
    rememberSound(next);
    if (!next[view]) talk.hushNow();
  }
  /** Opens the messages inside Voice, at one thing Lilt made or at the end. */
  function look(madeId?: string) {
    follow.current = madeId ? null : "end";
    setPeek(true);
    requestAnimationFrame(() => {
      if (madeId) document.getElementById(`made-${madeId}`)?.scrollIntoView({ block: "start" });
      else thread.current?.scrollTo({ top: thread.current.scrollHeight });
    });
  }

  /** Puts something from earlier with the next message, for Lilt to really look at again. */
  async function lookAgain(item: Media) {
    if (unsent.look.some((other) => other.id === item.id)) return;
    if (count >= LIMITS.attachments) return setNotice(`Up to ${LIMITS.attachments} things fit in one message.`);
    if (hidden) {
      // The server kept nothing of it, so it is sent again from here.
      const blob = await fetch(await link(item.id)).then((answer) => answer.blob()).catch(() => null);
      if (!blob) return setNotice("That one is not here any more.");
      add([{ ...item, id: crypto.randomUUID(), blob, url: URL.createObjectURL(blob), originalSound: true }]);
    } else setUnsent((now) => ({ ...now, look: [...now.look, item] }));
    if (view === "chat") setFocus((times) => times + 1);
  }

  const sendsTry = view === "voice" && !staged && !talk.waiting;
  const onTry = (madeId: string, draft: Draft) => {
    hold([draft]);
    if (sendsTry) return send({ ...NOTHING, media: [draft], tries: { [draft.id]: madeId } });
    setUnsent((now) => ({ ...now, media: [...now.media, draft], tries: { ...now.tries, [draft.id]: madeId } }));
  };
  const tryNow = useRef(onTry);
  useEffect(() => {
    tryNow.current = onTry;
  });
  const table = useMemo<Table>(
    () => ({
      hidden,
      versions: (root) => turns.flatMap((turn) => turn.made.filter((item) => item.root === root)),
      change: (madeId, next) => setTurns((list) => withChange(list, madeId, next)),
      onTry: (madeId, draft) => tryNow.current(madeId, draft),
      sends: sendsTry,
    }),
    [hidden, sendsTry, turns],
  );

  // The messages keep their place while someone reads. They only move along for a message that was just sent.
  const thread = useRef<HTMLDivElement>(null);
  const urgent = last?.danger != null;
  const there = !empty;
  useEffect(() => {
    const box = thread.current;
    if (!box) return;
    const bottom = () => box.scrollHeight - box.clientHeight;
    const go = () => {
      if (!follow.current) return;
      const latest = follow.current === "latest" && !urgent ? box.querySelector("[data-latest]") : null;
      // A reply taller than the screen is read from its beginning.
      const top = latest ? latest.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop - 4 : Infinity;
      box.scrollTop = Math.max(0, Math.min(bottom(), top));
    };
    go();
    const grown = new ResizeObserver(go);
    grown.observe(box);
    grown.observe(box.firstElementChild!);
    const stay = () => void (follow.current = null);
    const moved = () => {
      const left = bottom() - box.scrollTop;
      setAway(left > 160);
      if (left < 24 && follow.current === null) follow.current = "end";
    };
    const moves = ["wheel", "touchmove", "pointerdown", "keydown"] as const;
    moves.forEach((name) => box.addEventListener(name, stay, { passive: true }));
    box.addEventListener("scroll", moved, { passive: true });
    return () => {
      grown.disconnect();
      moves.forEach((name) => box.removeEventListener(name, stay));
      box.removeEventListener("scroll", moved);
    };
  }, [there, urgent]);

  // Going somewhere else: only what cannot wait for them is asked about.
  useEffect(() =>
    guard(() => {
      if (listening || micOpen()) return { title: "You’re still recording", text: "If you leave now, this recording is deleted.", yes: "Delete it and leave", no: "Keep recording", onYes: talk.closeMic };
      if (hidden && talk.waiting && !stuck) return { title: "Lilt is still answering", text: "If you leave now, this reply is lost. What you sent waits in your private conversation.", yes: "Leave", no: "Stay here" };
      return null;
    }),
  );
  // Words of a normal conversation survive a refresh. Files do not, and nothing private does.
  const fragile = unsent.media.length > 0 || (hidden && (turns.length > 0 || staged || talk.waiting !== null)) || recordingElsewhere;
  useEffect(() => {
    if (!fragile) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [fragile]);

  // Whether a talk is kept never changes halfway. With something said or waiting, switching starts another talk, after asking.
  const begun = !empty || loaded === "waiting";
  const other = hidden ? "/talk" : "/talk?private";
  function toggle() {
    if (begun || staged) return setSheet("switch");
    if (hidden) endPrivate();
    window.history.replaceState(null, "", other);
  }
  function change(bring: boolean) {
    const { text, media } = unsent;
    setSheet(null);
    if (bring) save(place.current, NOTHING);
    if (hidden) {
      // Put aside first, because ending it clears everything that is left of it.
      save(PRIVATE, NOTHING);
      finishPrivate();
    }
    if (bring) {
      setUnsent(NOTHING);
      park(hidden ? NEW : PRIVATE, { text, media });
    }
    window.history.replaceState(null, "", other);
  }
  function finishPrivate() {
    talk.closeMic();
    talk.reset();
    ended.current = true;
    forgetSpoken(turns.map((turn) => turn.id));
    endPrivate();
  }
  function fresh(): boolean {
    if (!hidden) return false;
    if (begun || staged) setSheet("end");
    return true;
  }
  async function openCamera(what: "photo" | "video") {
    const open = (await allowed("camera")) && (what === "photo" || (await allowed("microphone")));
    setSheet(open ? what : `ask-${what}`);
  }
  function closeAdd() {
    setSheet(null);
    setReplacing(null);
  }

  const ring: RingMode = listening ? "listening" : state === "thinking" || state === "replying" ? state : problem ? "problem" : empty ? "idle" : "rest";
  const micResting = state === "thinking" || state === "limit" || recordingElsewhere;
  const made = newest(turns).at(0);
  const timer = <Timer key="timer" />;
  const room = LIMITS.attachments - count + (replacing ? 1 : 0);

  return (
    <Shell
      onNew={fresh}
      middle={
        <>
          <div className="seg views" role="group" aria-label="How to talk with Lilt">
            <button type="button" aria-pressed={view === "voice"} disabled={recordingElsewhere} onClick={() => choose("voice")}>
              Voice
            </button>
            <button type="button" aria-pressed={view === "chat"} disabled={recordingElsewhere} onClick={() => choose("chat")}>
              Chat
            </button>
          </div>
          <button className="kept" type="button" data-on={hidden} disabled={busy} aria-label={hidden ? "Private conversation. Switch to normal" : "Normal conversation. Switch to private"} onClick={toggle}>
            {hidden ? <LockIcon /> : <OpenLockIcon />} {hidden ? "Private" : "Normal"}
          </button>
        </>
      }
    >
      <main className="talk" data-view={view} data-peek={peek}>
        <h1 className="sr">Talk</h1>
        {inDanger ? (
          <div className="help-now">
            <Help {...inDanger} />
          </div>
        ) : null}

        {view === "voice" && peek ? (
          <div className="peekbar">
            <button type="button" disabled={recordingElsewhere} onClick={() => (hush(), stop(), setPeek(false))}>
              <BackIcon /> Back to the ring
            </button>
          </div>
        ) : null}

        {there ? (
          // It stays on the page in both views, so that a quiz, a piece or a small program is as they left it.
          <div className="thread" ref={thread} tabIndex={-1} data-away={!reading} inert={!reading}>
            <div>
              <TableContext value={table}>
                {turns.map((turn, index) => {
                  const day = dayLabel(turn.createdAt);
                  return (
                    <div key={turn.id} data-latest={!talk.waiting && index === turns.length - 1 ? "" : undefined}>
                      {index === 0 || day !== dayLabel(turns[index - 1].createdAt) ? <p className="day">{day}</p> : null}
                      <TurnView
                        turn={turn}
                        hidden={hidden}
                        making={making[turn.id]}
                        looked={turn.looked.flatMap((each) => turns.flatMap((other) => other.media.filter((item) => item.id === each).map((item) => ({ item, at: other.createdAt }))))}
                        listen={<Listen turn={turn} saying={saying} disabled={listening || recordingElsewhere} onSay={() => (quiet(), talk.hushNow(), void say(turn))} onStop={stopSaying} />}
                        onAgain={(item) => void lookAgain(item)}
                        onMake={() => start(turn)}
                        onChange={(next) => setTurns((list) => list.map((item) => (item.id === next.id ? next : item)))}
                        onDelete={(gone) => {
                          const files = turns.find((item) => item.id === gone)?.media.map((item) => item.id) ?? [];
                          setUnsent((now) => ({ ...now, look: now.look.filter((item) => !files.includes(item.id)) }));
                          setTurns((list) => list.filter((item) => item.id !== gone));
                        }}
                      />
                    </div>
                  );
                })}
              </TableContext>
              {talk.waiting ? (
                <Going
                  message={talk.waiting}
                  state={state}
                  stage={talk.stage}
                  notes={talk.notes}
                  text={talk.text}
                  onRetry={() => void talk.retry()}
                  onEdit={talk.edit}
                  onDiscard={talk.reset}
                  onCancel={() => void talk.cancel()}
                />
              ) : offered ? (
                <aside className="invite" aria-label="Save your conversations">
                  <p>
                    <b>Save your conversations</b>
                    For now they’re only in this browser. Add an email to open them anywhere.
                  </p>
                  <button className="btn quiet" type="button" onClick={() => setSheet("save")}>
                    Add your email
                  </button>
                  <button className="away" type="button" aria-label="Not now" onClick={answered}>
                    <CloseIcon />
                  </button>
                </aside>
              ) : null}
            </div>
          </div>
        ) : null}

        {loaded === "failed" ? (
          <div className="opener">
            <p className="say">That conversation did not load.</p>
            <p>Check your connection and open it again.</p>
          </div>
        ) : view === "chat" ? (
          empty && loaded === "done" ? <Opener hidden={hidden} onDetails={() => setSheet("private")} /> : null
        ) : peek ? null : (
          <section className="voice" aria-label="Voice">
            <div className="bar">
              {turns.length > 0 ? (
                <button type="button" onClick={() => look()}>
                  <ChatIcon /> Earlier messages
                </button>
              ) : null}
              <button className="aloud" type="button" aria-pressed={sound.voice} aria-label="Speak replies" title={sound.voice ? "Replies are spoken" : "Replies are not spoken"} onClick={speakOrNot}>
                {sound.voice ? <SpeakIcon /> : <MuteIcon />}
              </button>
            </div>
            <div className="scene" data-ring-mode={ring}>
              {ring === "idle" && loaded === "done" ? <Opener hidden={hidden} onDetails={() => setSheet("private")} /> : null}
              <div className="spot" data-ring="" />
              {ring === "thinking" ? (
                <div className="live" role="status">
                  <p className="stage-name">{stageName(talk.stage)}</p>
                  <ul className="notes">
                    {talk.notes.map((note) => (
                      <li key={note}>{note}</li>
                    ))}
                  </ul>
                </div>
              ) : ring === "replying" ? (
                <div className="live">{talk.words.length === 0 || talk.stopped ? <div className="rest"><Say text={talk.text} /></div> : <Caption words={talk.words} clock={talk.clock} />}</div>
              ) : ring === "rest" && last ? (
                <div className="live">
                  <div className="rest" tabIndex={0} role="region" aria-label="Lilt’s last reply">
                    <Say text={last.reply} />
                    {last.written ? <Beside written={last.written} /> : null}
                  </div>
                  <div className="next">
                    <Listen turn={last} saying={saying} disabled={false} onSay={() => (quiet(), void say(last))} onStop={stopSaying} />
                    {last.making ? <span role="status">{making[last.id] === "working" ? "Making it" : <button type="button" onClick={() => look()}>Not made yet</button>}</span> : null}
                    {made && !last.danger ? (
                      <button type="button" onClick={() => look(last.adjusted?.id ?? made.id)}>
                        Open {made.block.title}
                      </button>
                    ) : null}
                  </div>
                </div>
              ) : null}
            </div>
          </section>
        )}

        {view === "chat" ? (
          <div className="foot">
            {away && there ? (
              <button className="newest" type="button" aria-label="Go to the latest message" onClick={() => ((follow.current = "end"), thread.current?.scrollTo({ top: thread.current.scrollHeight, behavior: "smooth" }))}>
                <DownIcon />
              </button>
            ) : null}
            {listening ? null : mic === "denied" || state === "limit" || state === "refused" ? (
              <div className="strip" role="status">
                <p>
                  <b>{problem![0]}</b> {problem![1]}
                </p>
                {mic === "denied" || inDanger ? null : <HelpLink className="help-link" />}
                <button type="button" onClick={() => (mic === "denied" ? talk.closeMic() : talk.reset())}>
                  Close
                </button>
              </div>
            ) : state === "replying" && sound.chat && !talk.stopped ? (
              <div className="strip">
                <p>Lilt is speaking</p>
                <button type="button" aria-label="Stop speaking" onClick={talk.hushNow}>
                  Stop
                </button>
              </div>
            ) : notice ? (
              <Notice text={notice} onClose={() => setNotice("")} />
            ) : null}
            <ChatBar
              unsent={unsent}
              blocked={blocked}
              sound={sound.chat}
              recording={listening ? { level: talk.level, note: talk.micNote, timer } : null}
              micOff={recordingElsewhere || count >= LIMITS.attachments}
              focus={focus}
              onText={(text) => setUnsent((now) => ({ ...now, text }))}
              onRemove={remove}
              onReplace={(item) => (setReplacing(item.id), setSheet("add"))}
              onAdd={() => setSheet("add")}
              onSound={speakOrNot}
              onMic={tapMic}
              onDiscard={talk.closeMic}
              onSend={() => send()}
            />
          </div>
        ) : (
          <div className="foot">
            {staged && !listening ? (
              <div className="staged">
                <Tray unsent={unsent} onRemove={remove} onReplace={(item) => (setReplacing(item.id), setSheet("add"))} />
                {unsent.text.trim() ? (
                  <button className="wrote" type="button" aria-label="Change what you wrote" onClick={write}>
                    {unsent.text}
                  </button>
                ) : null}
                <button className="btn" type="button" disabled={blocked !== null || !ready} onClick={() => send()}>
                  Send
                </button>
              </div>
            ) : null}
            {notice && !listening ? <Notice text={notice} onClose={() => setNotice("")} /> : null}
            {listening ? (
              <div className="hint">
                {timer}
                <span role="status">{talk.micNote ?? (original ? "Recording original audio. " : "") + (waits.current ? "Tap when you’re done. It waits for you to send it" : "Tap when you’re done, and it’s sent")}</span>
              </div>
            ) : (
              <div className="hint" role="status">
                {problem && !(peek && talk.waiting) ? (
                  <>
                    <b>{problem[0]}</b>
                    <span>{problem[1]}</span>
                    {mic !== "denied" && !inDanger ? <HelpLink className="help-link" /> : null}
                  </>
                ) : staged ? (
                  <span>{blocked ?? (unsent.media.some((item) => item.kind === "audio") ? "Nothing is sent until you tap Send." : "Tap the mic to add your voice. Nothing is sent until you tap Send.")}</span>
                ) : state === "replying" && !talk.stopped && sound.voice ? (
                  <span>Tap to jump in</span>
                ) : state === "idle" && empty ? (
                  <>
                    <b>{original ? "Tap to record original audio" : "Tap to talk"}</b>
                    <span>Tap again and it’s sent</span>
                  </>
                ) : null}
              </div>
            )}
            <div className="dock">
              <Dock
                state={mic === "denied" ? "idle" : state}
                listening={listening}
                speaking={state === "replying" && !talk.stopped && talk.words.length > 0}
                onAdd={() => setSheet("add")}
                onType={write}
                onDiscard={talk.closeMic}
                onCancel={() => void talk.cancel()}
                onStop={talk.hushNow}
                onEdit={talk.edit}
                onDrop={talk.reset}
                mic={
                  <button
                    className="tap"
                    type="button"
                    data-ring={peek ? "mic" : undefined}
                    data-dim={state === "replying" && !listening}
                    aria-disabled={micResting && !listening}
                    aria-label={listening ? (waits.current ? "Stop recording" : "Stop and send") : state === "replying" ? "Jump in" : state === "thinking" ? "Lilt is thinking" : state === "limit" ? "Resting until tomorrow" : stuck && mic !== "denied" ? "Try again" : "Talk"}
                    onClick={() => (micResting && !listening ? undefined : tapMic())}
                  >
                    {listening ? <StopIcon /> : <MicIcon />}
                  </button>
                }
              />
            </div>
          </div>
        )}
        {view === "voice" ? <Ring mode={ring} level={talk.level} /> : null}
        <p className="sr" role="status">{last && state === "idle" && shown.current > 0 && !sound[view] && born.current ? last.reply : ""}</p>
      </main>

      {mic === "permission" ? (
        <Sheet title="Microphone access" onClose={talk.closeMic}>
          <p>Lilt listens to how you sound, not only to what you say. It records only after you tap the mic, until you tap again.</p>
          <p>{hidden ? "Lilt is an AI, and so is its voice. Your recording goes to OpenAI to be understood, and is deleted after the reply. If a reply fails, it can stay for about a day so you can retry." : "Lilt is an AI, and so is its voice. Your recordings go to OpenAI to be understood, and are kept so you can play them back."}</p>
          <div className="answers">
            <button
              className="btn"
              type="button"
              onClick={() => {
                consent("microphone", true);
                void talk.listen(false);
              }}
            >
              Allow microphone
            </button>
            <button
              className="btn quiet"
              type="button"
              onClick={() => {
                talk.closeMic();
                write();
              }}
            >
              Type instead
            </button>
          </div>
        </Sheet>
      ) : sheet === "ask-photo" || sheet === "ask-video" ? (
        <Sheet title="Camera access" onClose={closeAdd}>
          <p>{sheet === "ask-photo" ? "Lilt uses the camera to take the photo you choose to share." : "Lilt uses the camera and microphone to record the video you choose to share."} Nothing is sent until you’ve looked at it and tapped Send.</p>
          <p>What you send goes to OpenAI to be understood. {hidden ? "In a private conversation it’s deleted after the reply, or within about a day if the reply fails." : "It’s kept in your conversation until you delete it."}</p>
          <div className="answers">
            <button className="btn" type="button" onClick={() => setSheet(sheet === "ask-photo" ? "photo" : "video")}>
              Allow camera
            </button>
            <button className="btn quiet" type="button" onClick={() => setSheet("add")}>
              Back
            </button>
          </div>
        </Sheet>
      ) : sheet === "private" ? (
        <PrivateSheet onClose={() => setSheet(null)} />
      ) : sheet === "add" ? (
        <AddSheet room={room} original={original} onOriginal={setOriginal} onCamera={(what) => void openCamera(what)} onFiles={add} onClose={closeAdd} />
      ) : sheet === "photo" || sheet === "video" ? (
        <Camera photo={sheet === "photo"} original={original} onDone={(draft) => add([draft])} onClose={closeAdd} />
      ) : sheet === "switch" ? (
        <Confirm
          title={hidden ? "Start a normal conversation?" : privateNow() ? "Go to your private conversation?" : "Start a private conversation?"}
          text={[
            !begun ? "" : hidden ? "This private conversation ends here, and can’t be opened again." : "This one stays as it is, in your conversations.",
            hidden ? "The new one is kept in your history." : "A private conversation is not kept in your history, memory or Patterns.",
            !staged ? "" : hidden ? "What you have not sent yet is deleted, unless you bring it along. Then it counts as normal." : "What you have not sent yet waits here, unless you bring it along.",
          ].filter(Boolean).join(" ")}
          yes={hidden ? "Start normal" : privateNow() ? "Go to private" : "Start private"}
          also={ready ? { name: "Bring my draft along", act: () => change(true) } : undefined}
          no="Stay here"
          busy={false}
          problem=""
          onYes={() => change(false)}
          onClose={() => setSheet(null)}
        />
      ) : sheet === "end" ? (
        <Confirm
          title="Start a new private conversation?"
          text={`This one ends here, and can’t be opened again.${staged ? " What you have not sent yet is deleted." : ""}`}
          yes="End it and start new"
          no="Stay here"
          busy={false}
          problem=""
          onYes={() => {
            finishPrivate();
            onAgain();
          }}
          onClose={() => setSheet(null)}
        />
      ) : sheet === "save" ? (
        <SignInSheet guest onClose={() => setSheet(null)} />
      ) : null}
    </Shell>
  );
}

const stageName = (stage: Stage) => (stage.name === "uploading" ? `Sending${stage.share > 0 ? ` ${Math.round(stage.share * 100)}%` : ""}` : STAGES[stage.name]);

function Notice({ text, onClose }: { text: string; onClose: () => void }) {
  return (
    <div className="strip" role="status">
      <p>{text}</p>
      <button type="button" aria-label="Close this note" onClick={onClose}>
        <CloseIcon />
      </button>
    </div>
  );
}

type DockProps = { state: TalkState; listening: boolean; speaking: boolean; mic: React.ReactNode } & Record<"onAdd" | "onType" | "onDiscard" | "onCancel" | "onStop" | "onEdit" | "onDrop", () => void>;

/** The microphone in the middle, and at most one thing on each side of it. */
function Dock({ state, listening, speaking, mic, onAdd, onType, onDiscard, onCancel, onStop, onEdit, onDrop }: DockProps) {
  const plain = (name: string, act: () => void) => (
    <button type="button" onClick={act}>
      {name}
    </button>
  );
  const add = (
    <button type="button" onClick={onAdd}>
      <PlusIcon /> Add
    </button>
  );
  const type = (
    <button type="button" onClick={onType}>
      <TypeIcon /> Type
    </button>
  );
  const [left, right] = listening
    ? [plain("Discard", onDiscard), null]
    : state === "thinking"
      ? [plain("Cancel", onCancel), add]
      : state === "offline" || state === "slow" || state === "failed"
        ? [plain("Edit", onEdit), plain("Discard", onDrop)]
        : state === "limit" || state === "refused"
          ? [plain("Close", onDrop), null]
          : [add, speaking ? (<button type="button" aria-label="Stop speaking" onClick={onStop}><StopIcon /> Stop</button>) : type];
  return (
    <>
      <div>{left}</div>
      {mic}
      <div>{right}</div>
    </>
  );
}

type GoingProps = { message: OnItsWay; state: TalkState; stage: Stage; notes: string[]; text: string } & Record<"onRetry" | "onEdit" | "onDiscard" | "onCancel", () => void>;

/** The message that was just sent, in its place among the others, with whatever there is of its reply. */
function Going({ message, state, stage, notes, text, onRetry, onEdit, onDiscard, onCancel }: GoingProps) {
  const problem = PROBLEMS[state];
  return (
    <div className="turn now" data-latest="">
      <div className="you-said">
        {message.media.map((item) => (
          <Clip key={item.id} media={item} name={item.kind === "image" ? "the photo you showed" : item.kind === "video" ? "your video" : "your recording"} />
        ))}
        {message.look.length > 0 ? <p className="soft small">{message.look.length === 1 ? "With something from earlier" : `With ${message.look.length} things from earlier`}</p> : null}
        {message.files > 0 ? <p className="soft small">{message.files === 1 ? "With a file" : `With ${message.files} files`}</p> : null}
        {message.text ? <p>{message.text}</p> : null}
      </div>
      {problem ? (
        <div className="lilt-said" role="status">
          <p className="wrong">
            <b>{problem[0]}</b> <span>{state === "offline" ? problem[1] : "What you sent is kept."}</span>
          </p>
          <div className="under">
            <button type="button" onClick={onRetry}>
              Try again
            </button>
            <button type="button" onClick={onEdit}>
              Edit
            </button>
            <button type="button" onClick={onDiscard}>
              Discard
            </button>
            <HelpLink className="help-link" />
          </div>
        </div>
      ) : (
        <div className="lilt-said">
          {text ? (
            <Say text={text} />
          ) : (
            <div role="status">
              <p className="stage-name">
                <i aria-hidden="true" /> {stageName(stage)}
              </p>
              {notes.length > 0 ? (
                <ul className="notes">
                  {notes.map((note) => (
                    <li key={note}>{note}</li>
                  ))}
                </ul>
              ) : null}
            </div>
          )}
          {state === "thinking" ? (
            <div className="under">
              <button type="button" onClick={onCancel}>
                Cancel
              </button>
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}

/** The latest version of each thing Lilt made in this talk, newest first. */
function newest(turns: Turn[]) {
  const found = new Map<string, Turn["made"][number]>();
  for (const item of turns.flatMap((turn) => turn.made)) if ((found.get(item.root)?.version ?? 0) <= item.version) found.set(item.root, item);
  return [...found.values()].reverse();
}

/** The same for everyone: someone else may be looking at the screen, so nothing from before shows here. */
function Opener({ hidden, onDetails }: { hidden: boolean; onDetails: () => void }) {
  return (
    <div className="opener">
      <p className="say">What’s on your mind today?</p>
      {/* Both take their room, so nothing moves when switching. */}
      <div className="which" role="status">
        <p data-off={hidden}>Talk, play, show me something, or let’s create something together.</p>
        <p data-off={!hidden}>
          This conversation won’t appear in your history, memory or Patterns.{" "}
          <button type="button" aria-haspopup="dialog" onClick={onDetails}>
            Learn how private conversations work.
          </button>
        </p>
      </div>
      {/* Said once, where a conversation begins, also to someone who only types. How it is processed is in the privacy policy. */}
      <p className="ai">Lilt is an AI, so it can get things wrong.</p>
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
