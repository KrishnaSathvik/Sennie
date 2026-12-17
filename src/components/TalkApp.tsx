"use client";

import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Camera } from "@/components/Camera";
import { Clip } from "@/components/Clip";
import { Ribbon, Strings } from "@/components/Flow";
import { Help, HelpLink } from "@/components/Help";
import { AddSheet, ChatBar, countOf } from "@/components/Composer";
import { BackIcon, CameraIcon, CloseIcon, DownIcon, EndIcon, GameIcon, LockIcon, MicIcon, MutedIcon, NoteIcon, OpenLockIcon, SparkIcon } from "@/components/icons";
import { Ring, type RingMode } from "@/components/Ring";
import { Confirm, Sheet } from "@/components/Sheet";
import { Shell } from "@/components/Shell";
import { SignInSheet } from "@/components/SignIn";
import { Arriving, Listen, TurnView } from "@/components/TurnView";
import { endedByRefresh, endPrivate, filesLost, isEmpty, keepPrivate, load, NEW, noteDone, noteEnded, NOTHING, park, PRIVATE, privateNow, save, sentFrom, together, type Unsent } from "@/lib/client/drafts";
import { guard } from "@/lib/client/leaving";
import { LIMITS, type Draft } from "@/lib/client/media-file";
import { hush } from "@/lib/client/band";
import { micOpen, useMicOpen } from "@/lib/client/one-sound";
import { pickOlder, RECENT } from "@/lib/context";
import type { Pace } from "@/lib/client/pace";
import { usePlayer } from "@/lib/client/player";
import { auth, CHANGED, consent, read } from "@/lib/client/session";
import { forgetSpoken, useSay } from "@/lib/client/spoken";
import { TableContext, useMaking, withChange, withMade, type Table } from "@/lib/client/use-made";
import { useLive, type CallOver, type CallStage, type CallState, type Speaking } from "@/lib/client/use-live";
import { allowed, useTalk, type Mic, type OnItsWay, type Stage, type TalkState } from "@/lib/client/use-talk";
import { clock, dayLabel } from "@/lib/client/when";
import { notThere } from "@/lib/reply-stream";
import type { Media, Turn } from "@/lib/types";

const PROBLEMS: Partial<Record<TalkState, [string, string]>> = {
  offline: ["No connection", "What you sent is kept. It goes again when you’re back."],
  slow: ["That took too long", "What you sent is kept. Tap to try again."],
  failed: ["That did not go through", "What you sent is kept. Tap to try again."],
  refused: ["I can’t take that one", "It is too long or the file is damaged. Sound can be 5 minutes, video one minute."],
  limit: ["That’s enough for today", "You can talk again tomorrow. Until you close this page, what you made is kept here."],
};
const MIC_OFF: [string, string] = ["The microphone is off", "Allow it in your browser’s settings, then try again. You can also type."];
/** Said once a call is over, when they did not end it themselves. */
const CALL_OVER: Record<Exclude<CallOver, "ended">, (connected: boolean, hidden: boolean) => string> = {
  denied: () => MIC_OFF.join(". "),
  quiet: () => "It was quiet for a while, so the call ended. Tap the voice button to go on.",
  limit: (connected) => `${connected ? "The call ended, because that’s enough for today." : "That’s enough for today."} You can talk again tomorrow.`,
  busy: () => "Sennie is still finishing something else. Try again in a moment.",
  stopped: () => "The live voice had to stop there. Sennie is still here: type or record, and you get an answer.",
  failed: (connected, hidden) => (connected ? `The call was cut off. ${hidden ? "What is shown here is what came through." : "What you said up to then is kept."}` : "The call did not connect. Check your connection and try again."),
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
const SLIP = 600;
const SETTLED_IN = 3; // Messages before saving is mentioned at all.

// For looking at a screen from /screens while developing.
const STATES: TalkState[] = ["limit", "offline", "failed", "slow", "refused"];
const MICS: Record<string, Mic> = { recording: "permission", denied: "denied" };
const EXAMPLE = { you: "I keep rushing the second half of it.", lilt: "Then let’s slow only that part down. Hum it once for me, just as fast as feels easy." };
const CALLS: Record<string, { state: CallState; speaking?: Speaking; stage?: CallStage; words?: typeof EXAMPLE }> = {
  permission: { state: "permission" },
  connecting: { state: "connecting" },
  listening: { state: "on", speaking: "you", words: { ...EXAMPLE, lilt: "" } },
  thinking: { state: "on", stage: "researching", words: { ...EXAMPLE, lilt: "" } },
  replying: { state: "on", speaking: "lilt", words: EXAMPLE },
};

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

type Sheets = "add" | "ask-photo" | "ask-video" | "photo" | "video" | "save" | "switch" | "end";

function Talk({ hidden, id, forced, onAdopt, onAgain }: { hidden: boolean; id: string | null; forced: string | null; onAdopt: (id: string) => void; onAgain: () => void }) {
  const kept = hidden ? privateNow() : null;
  const [turns, setTurns] = useState<Turn[]>(kept?.turns ?? []);
  const [loaded, setLoad] = useState<"waiting" | "done" | "failed">(id ? "waiting" : "done");
  const [original, setOriginal] = useState(false);
  /** Looking at what Sennie made without ending the call. */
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
  const said = (turn: Turn) => ({ you: [turn.request, turn.transcript].filter(Boolean).join("\n"), lilt: turn.reply });
  const before = (text = "") => ({
    // Older ones that still matter, picked here from the screen: the server has none of them. Nothing about danger.
    before: pickOlder(
      turns.slice(0, -RECENT).filter((turn) => !turn.crisis && !turn.danger).map((turn) => ({ id: turn.id, ...said(turn) })),
      [text, ...turns.slice(-2).map((turn) => said(turn).you), turns.at(-1)?.reply ?? ""].join(" "),
    ).map(({ you, lilt }) => ({ you, lilt })),
    earlier: turns.slice(-RECENT).map((turn) => ({ you: [turn.request, turn.transcript].filter(Boolean).join("\n").slice(0, 4000), lilt: turn.reply.slice(0, 1800) + (turn.making ? notThere(making[turn.id] === "working" ? "working" : "missing") : "") })),
    made: newest(turns).slice(0, 3).map(({ data: _, ...item }) => item),
  });
  function start(turn: Turn) {
    if (!turn.making) return;
    const here = before();
    const you = [turn.request, turn.transcript].filter(Boolean).join("\n").slice(0, 4000);
    void make(turn.id, hidden ? { brief: turn.making, earlier: [...here.earlier.slice(-5), { you, lilt: turn.reply.slice(0, 2000) }], made: here.made } : undefined);
  }

  function saved(turn: Turn) {
    if (turn.conversationId !== conversation.current) return;
    setTurns((list) => {
      if (list.some((item) => item.id === turn.id)) return list;
      const { adjusted, tried } = turn;
      const set = adjusted ? withChange(list, adjusted.id, { state: adjusted.state }) : list;
      const tries = tried && set.flatMap((each) => each.made).find((item) => item.id === tried.id)?.tries;
      return [...(tried && tries ? withChange(set, tried.id, { used: true, tries: [...tries, tried.result] }) : set), turn];
    });
    start(turn);
  }

  /** The last reply was heard, so a screen reader does not say it again. */
  const heard = useRef(false);
  /** The reply whose words are still coming in, though it is saved. */
  const [coming, setComing] = useState<{ id: string; pace: Pace } | null>(null);
  const talk = useTalk({
    initial: {
      state: STATES.find((name) => name === forced) ?? "idle",
      mic: MICS[forced ?? ""] ?? "off",
      waiting: ["offline", "failed", "slow"].includes(forced ?? "") ? { text: EXAMPLE.you, media: [], look: [], files: 0 } : null,
    },
    original,
    about: (text) => ({
      conversationId: (conversation.current ??= crypto.randomUUID()),
      private: hidden,
      ...(hidden ? before(text) : {}),
    }),
    onRecorded: (draft) => add([draft]),
    onEmpty: () => setNotice("No sound was recorded. Please record it again."),
    onSaved(turn, sent, pace) {
      if (turn.conversationId !== conversation.current) return;
      hold(sent);
      heard.current = false;
      setComing(pace ? { id: turn.id, pace } : null);
      saved(turn);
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
  const { saying, say, stop: stopSaying } = useSay(hidden);
  /** The last thing saved in this call, when it was about danger. */
  const careful = useRef<Turn | null>(null);
  const calling = useLive({
    about: () => ({ conversation: conversation.current!, private: hidden, ...(hidden ? before() : {}) }),
    onSaved(turn, help) {
      careful.current = help ? turn : null;
      heard.current = true;
      saved(turn);
    },
    onOver(why, connected) {
      if (why === "ended" || ended.current) return;
      setNotice(CALL_OVER[why](connected, hidden));
      // The voice broke off when it mattered most. What Sennie wrote is read out instead, so that it does not just go silent.
      if (careful.current && (why === "stopped" || why === "failed")) void say(careful.current);
    },
  });
  const live = forced && CALLS[forced] ? { ...calling, ...CALLS[forced] } : calling;
  /** The ring is open and they can talk. */
  const call = live.state === "connecting" || live.state === "on";
  const shown = useRef(turns.length);
  useEffect(() => {
    shown.current = turns.length;
    if (hidden && turns.length > 0 && !ended.current) keepPrivate({ id: conversation.current!, turns, urls: urls.current });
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
        // Refreshed or left while Sennie was answering. The reply may be here already, or still on its way.
        const left = sentFrom(id);
        if (!left) return;
        if (list?.some((turn) => turn.id === left.id)) noteDone(id, left.id);
        else void recover(left);
      })
      .catch(() => active && setLoad("failed"));
    return () => void (active = false);
  }, [id, recover]);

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

  const recordingElsewhere = useMicOpen() && mic !== "on" && live.state === "off";
  const reading = !call || peek; // The messages are on the screen.

  const problem = mic === "denied" ? MIC_OFF : PROBLEMS[state];
  const stuck = state === "offline" || state === "slow" || state === "failed";
  const listening = mic === "on";
  const busy = listening || live.state !== "off" || state === "thinking" || (state === "replying" && talk.waiting !== null);
  const empty = turns.length === 0 && !talk.waiting;
  const last = turns.at(-1);
  const count = countOf(unsent);
  const staged = !isEmpty(unsent);
  const ready = unsent.text.trim() !== "" || unsent.media.length > 0;

  /** Nothing is on its way, so a tapped suggestion can go at once. */
  const open = !busy && !stuck && !talk.waiting && live.state === "off" && !recordingElsewhere;
  const blocked = !staged
    ? null
    : stuck
      ? "Try the last message again, or take it back, before sending this."
      : talk.waiting
        ? "You can send this once Sennie has answered."
      : live.state !== "off"
        ? "You can send this once the call is saved."
        : count > LIMITS.attachments
          ? `That’s ${count} things. Up to ${LIMITS.attachments} fit in one message.`
          : !ready
            ? "Say or write what you want to know about it."
            : null;

  // The numbers stay in sight while it is being answered, when that failed, and through a whole call. Beside the messages they are with the message.
  const held = call || live.state === "saving";
  const danger = held ? (live.help ?? (last?.danger ? last : undefined)) : (talk.help ?? (problem ? last : undefined));
  const inDanger = danger?.danger && (held || state !== "idle" || problem) ? { danger: danger.danger, country: danger.country } : null;

  function quiet() {
    stop();
    stopSaying();
    hush();
  }

  const follow = useRef<"end" | "latest" | null>("end");
  /** A new conversation gets its name and address once something happens in it. */
  function adopt() {
    if (hidden || conversation.current) return void (conversation.current ??= crypto.randomUUID());
    born.current = true;
    conversation.current = crypto.randomUUID();
    save(place.current, NOTHING);
    place.current = conversation.current;
    save(place.current, unsent);
    onAdopt(conversation.current);
  }
  /** Sends what is put together, or only these words. Then what is put together stays for the next message. */
  function send(words?: string) {
    if (performance.now() - halted.current < SLIP) return;
    quiet();
    setNotice("");
    adopt();
    if (words === undefined) setUnsent(NOTHING);
    follow.current = "latest";
    void talk.submit(words === undefined ? unsent : { ...NOTHING, text: words });
  }
  // Other buttons take the place of the one that stops a reply. A second tap on it, or one just as the reply ends, must not start a call or send again.
  const freed = useRef(-Infinity);
  const halted = useRef(-Infinity);
  const going = talk.waiting !== null && (state === "thinking" || state === "replying");
  useEffect(() => {
    if (going) return () => void (freed.current = performance.now());
  }, [going]);
  function stopReply() {
    halted.current = performance.now();
    void talk.cancel();
  }
  function tapMic() {
    quiet();
    void talk.tapMic();
  }
  /** The voice button. From here on they only talk. */
  function speak() {
    if (performance.now() - freed.current < SLIP) return;
    quiet();
    setNotice("");
    setPeek(false);
    adopt();
    careful.current = null;
    follow.current = "end";
    void calling.start();
  }
  /** Shows the messages during a call, at one thing Sennie made or at the end. */
  function look(madeId?: string) {
    follow.current = madeId ? null : "end";
    setPeek(true);
    requestAnimationFrame(() => {
      if (madeId) document.getElementById(`made-${madeId}`)?.scrollIntoView({ block: "start" });
      else thread.current?.scrollTo({ top: thread.current.scrollHeight });
    });
  }

  /** Puts something from earlier with the next message, for Sennie to really look at again. */
  async function lookAgain(item: Media) {
    if (unsent.look.some((other) => other.id === item.id)) return;
    if (count >= LIMITS.attachments) return setNotice(`Up to ${LIMITS.attachments} things fit in one message.`);
    if (hidden) {
      // The server kept nothing of it, so it is sent again from here.
      const blob = await fetch(await link(item.id)).then((answer) => answer.blob()).catch(() => null);
      if (!blob) return setNotice("That one is not here any more.");
      add([{ ...item, id: crypto.randomUUID(), blob, url: URL.createObjectURL(blob), originalSound: true }]);
    } else setUnsent((now) => ({ ...now, look: [...now.look, item] }));
    setFocus((times) => times + 1);
  }

  const onTry = (madeId: string, draft: Draft) => {
    hold([draft]);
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
    }),
    [hidden, turns],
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
      const to = Math.max(0, Math.min(bottom(), top));
      const step = to - box.scrollTop;
      // A little further for each new line of a reply, so it glides. Anything longer is gone to at once.
      const glide = latest && step > 0 && step < box.clientHeight / 2 && !matchMedia("(prefers-reduced-motion: reduce)").matches;
      box.scrollTo({ top: to, behavior: glide ? "smooth" : "instant" });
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
      if (call) return { title: "You’re still talking", text: "If you leave now, the call ends.", yes: "End it and leave", no: "Keep talking", onYes: calling.end };
      if (listening || micOpen()) return { title: "You’re still recording", text: "If you leave now, this recording is deleted.", yes: "Delete it and leave", no: "Keep recording", onYes: talk.closeMic };
      if (hidden && talk.waiting && !stuck) return { title: "Sennie is still answering", text: "If you leave now, this reply is lost. What you sent waits in your private conversation.", yes: "Leave", no: "Stay here" };
      return null;
    }),
  );
  // Words of a normal conversation survive a refresh. Files do not, and nothing private does.
  const fragile = unsent.media.length > 0 || (hidden && (turns.length > 0 || staged || call || talk.waiting !== null)) || recordingElsewhere;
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
    calling.end();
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

  const ring: RingMode = live.state === "connecting" ? "thinking" : live.speaking === "lilt" ? "replying" : live.stage ? "thinking" : live.muted ? "rest" : "listening";
  const made = newest(turns).at(0);
  const room = LIMITS.attachments - count + (replacing ? 1 : 0);

  return (
    <Shell
      onNew={fresh}
      middle={
          <button className="kept" type="button" data-on={hidden} disabled={busy} aria-label={hidden ? "Private conversation. Switch to normal" : "Normal conversation. Switch to private"} onClick={toggle}>
            {hidden ? <LockIcon /> : <OpenLockIcon />} {hidden ? "Private" : "Normal"}
          </button>
      }
    >
      <main className="talk" data-view={call ? "voice" : "chat"} data-peek={call && peek}>
        <h1 className="sr">Talk</h1>
        {inDanger ? (
          <div className="help-now">
            <Help {...inDanger} />
          </div>
        ) : null}

        {call && peek ? (
          <div className="peekbar">
            <button type="button" onClick={() => (hush(), stop(), setPeek(false))}>
              <BackIcon /> Back to the ring
            </button>
          </div>
        ) : null}

        {there ? (
          // It stays on the page during a call, so that a quiz, a piece or a small program is as they left it.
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
                        listen={<Listen turn={turn} saying={saying} disabled={listening || recordingElsewhere || live.state !== "off"} onSay={() => (quiet(), void say(turn))} onStop={stopSaying} />}
                        pace={coming?.id === turn.id ? coming.pace : undefined}
                        onCame={() => setComing(null)}
                        onAgain={(item) => void lookAgain(item)}
                        onMake={() => start(turn)}
                        onAsk={open ? (words) => send(words) : undefined}
                        onChange={(next) => setTurns((list) => list.map((item) => (item.id === next.id ? next : item)))}
                      />
                    </div>
                  );
                })}
              </TableContext>
              {talk.waiting ? (
                <Going
                  message={talk.waiting}
                  day={last && dayLabel(last.createdAt) === dayLabel(new Date().toISOString()) ? null : dayLabel(new Date().toISOString())}
                  state={state}
                  stage={talk.stage}
                  notes={talk.notes}
                  text={talk.text}
                  pace={talk.pace}
                  onRetry={() => void talk.retry()}
                  onEdit={talk.edit}
                  onDiscard={talk.reset}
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
        ) : !call ? (
          empty && loaded === "done" ? <Opener hidden={hidden} free={open} onAsk={(words) => send(words)} onShow={() => setSheet("add")} onPlay={tapMic} /> : null
        ) : peek ? null : (
          <section className="voice" aria-label="Live call">
            <div className="scene">
              <div className="spot" data-ring="" />
              <div className="live">
                {live.words.you || live.words.lilt ? (
                  <CallWords {...live.words} />
                ) : live.state === "on" ? (
                  <p className="say">{empty ? "I’m listening." : "Go on, I’m listening."}</p>
                ) : null}
                {last?.making || (made && !inDanger) ? (
                  <div className="next">
                    {last?.making ? <span role="status">{making[last.id] === "working" ? "Making it" : <button type="button" onClick={() => look()}>Not made yet</button>}</span> : null}
                    {made && !inDanger ? (
                      <button type="button" onClick={() => look(last?.adjusted?.id ?? made.id)}>
                        Open {made.block.title}
                      </button>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </div>
          </section>
        )}

        {!call ? (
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
            ) : live.state === "saving" ? (
              <div className="strip" role="status">
                <p>{live.help ? "Sennie is still here. The answer is coming." : "Writing down what you said"}</p>
              </div>
            ) : notice ? (
              <Notice text={notice} onClose={() => setNotice("")} />
            ) : null}
            <ChatBar
              unsent={unsent}
              blocked={blocked}
              recording={listening ? { level: talk.level, note: talk.micNote, timer: <Timer /> } : null}
              micOff={recordingElsewhere || live.state !== "off" || count >= LIMITS.attachments}
              voiceOff={recordingElsewhere || live.state !== "off" || talk.waiting !== null}
              focus={focus}
              onText={(text) => setUnsent((now) => ({ ...now, text }))}
              onRemove={remove}
              onReplace={(item) => (setReplacing(item.id), setSheet("add"))}
              onAdd={() => setSheet("add")}
              onMic={tapMic}
              onVoice={speak}
              onStop={going ? stopReply : undefined}
              onDiscard={talk.closeMic}
              onSend={() => send()}
            />
          </div>
        ) : (
          <div className="foot">
            <p className="hint" role="status" aria-live={live.state === "connecting" || live.muted || live.stage ? "polite" : "off"}>
              {live.state === "connecting" ? "Connecting" : live.muted ? "Muted. Sennie can’t hear you." : live.stage ? STAGES[live.stage === "understanding" ? "thinking" : live.stage] : live.speaking === "lilt" ? "Just talk to cut in" : "Sennie is listening"}
            </p>
            <div className="dock">
              <button type="button" aria-pressed={live.muted} disabled={live.state !== "on"} onClick={() => live.mute(!live.muted)}>
                <i>{live.muted ? <MutedIcon /> : <MicIcon />}</i> {live.muted ? "Unmute" : "Mute"}
              </button>
              <button className="end" type="button" onClick={live.end}>
                <i>
                  <EndIcon />
                </i>{" "}
                End
              </button>
            </div>
          </div>
        )}
        {call ? <Ring mode={ring} level={live.level} /> : null}
        <p className="sr" role="status">{last && state === "idle" && shown.current > 0 && !call && !heard.current && born.current ? last.reply : ""}</p>
      </main>

      {mic === "permission" || live.state === "permission" ? (
        <Sheet title="Microphone access" onClose={mic === "permission" ? talk.closeMic : calling.end}>
          <p>Sennie listens to how you sound, not only to what you say. {mic === "permission" ? "It records only after you tap to record, until you tap again." : "It listens from when you tap the voice button until you tap End, and you can mute yourself."}</p>
          <p>
            Sennie is an AI, and so is its voice.{" "}
            {mic !== "permission"
              ? `While you talk, the sound goes live to OpenAI, which answers with Sennie’s voice. Sennie does not keep the sound. ${hidden ? "What was said is shown here as text until this private conversation ends." : "What was said is kept as text in your conversation."}`
              : hidden
                ? "Your recording goes to OpenAI to be understood, and is deleted after the reply. If a reply fails, it can stay for about a day so you can retry."
                : "Your recordings go to OpenAI to be understood, and are kept so you can play them back."}
          </p>
          <div className="answers">
            <button
              className="btn"
              type="button"
              onClick={() => {
                consent("microphone", true);
                void (mic === "permission" ? talk.listen() : calling.connect());
              }}
            >
              Allow microphone
            </button>
            <button
              className="btn quiet"
              type="button"
              onClick={() => {
                if (mic === "permission") talk.closeMic();
                else calling.end();
                setFocus((times) => times + 1);
              }}
            >
              Type instead
            </button>
          </div>
        </Sheet>
      ) : sheet === "ask-photo" || sheet === "ask-video" ? (
        <Sheet title="Camera access" onClose={closeAdd}>
          <p>{sheet === "ask-photo" ? "Sennie uses the camera to take the photo you choose to share." : "Sennie uses the camera and microphone to record the video you choose to share."} Nothing is sent until you’ve looked at it and tapped Send.</p>
          <p>What you send goes to OpenAI to be understood. {hidden ? "In a private conversation it’s deleted after the reply, or within about a day if the reply fails." : "It’s kept with your conversation."}</p>
          <div className="answers">
            <button className="btn" type="button" onClick={() => setSheet(sheet === "ask-photo" ? "photo" : "video")}>
              Allow camera
            </button>
            <button className="btn quiet" type="button" onClick={() => setSheet("add")}>
              Back
            </button>
          </div>
        </Sheet>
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

type GoingProps = { message: OnItsWay; /** When it is the first of its day. */ day: string | null; state: TalkState; stage: Stage; notes: string[]; text: string; pace: Pace } & Record<"onRetry" | "onEdit" | "onDiscard", () => void>;

/** The message that was just sent, in its place among the others, with whatever there is of its reply. Everything stands where it will stand once that is saved. */
function Going({ message, day, state, stage, notes, text, pace, onRetry, onEdit, onDiscard }: GoingProps) {
  const problem = PROBLEMS[state];
  return (
    <div className="turn now" data-latest="">
      {day ? <p className="day">{day}</p> : null}
      <div className="you-said">
        {message.media.map((item) => (
          <div key={item.id}>
            <Clip media={item} name={item.kind === "image" ? "the photo you showed" : item.kind === "video" ? "your video" : "your recording"} />
            <div className="again" />
          </div>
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
            <>
              <Arriving text={text} pace={pace} />
              <div className="under more">
                <Strings />
              </div>
            </>
          ) : (
            <div role="status">
              <p className="stage-name">
                <Strings /> <span>{stageName(stage)}</span>
              </p>
              {notes.length > 0 ? (
                <ul className="notes">
                  {notes.map((note) => (
                    <li key={note}>{note}</li>
                  ))}
                </ul>
              ) : null}
              <div className="under more" />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** The latest version of each thing Sennie made in this talk, newest first. */
function newest(turns: Turn[]) {
  const found = new Map<string, Turn["made"][number]>();
  for (const item of turns.flatMap((turn) => turn.made)) if ((found.get(item.root)?.version ?? 0) <= item.version) found.set(item.root, item);
  return [...found.values()].reverse();
}

/** These are sent as they stand. The other two only open the microphone or the ways to add something. */
const ASKED = [
  { icon: <GameIcon />, name: "Make a game", words: "Make a game" },
  { icon: <SparkIcon />, name: "Surprise me", words: "Surprise me with something" },
];

/** The same for everyone: someone else may be looking at the screen, so nothing from before shows here. */
function Opener({ hidden, free, onAsk, onShow, onPlay }: { hidden: boolean; free: boolean; onAsk: (words: string) => void; onShow: () => void; onPlay: () => void }) {
  return (
    <div className="opener">
      <Ribbon quiet={hidden} />
      <p className="say">What’s on your mind today?</p>
      {/* Both take their room, so nothing moves when switching. */}
      <div className="which" role="status">
        <p data-off={hidden}>Talk, play, show me something, or let’s create something together.</p>
        <p data-off={!hidden}>This conversation won’t appear in your history, memory or Patterns.</p>
      </div>
      <ul className="suggest" aria-label="Ways to start">
        {[
          { icon: <NoteIcon />, name: "Hear me play", act: onPlay },
          { icon: <CameraIcon />, name: "Look at this", act: onShow },
          ...ASKED.map(({ icon, name, words }) => ({ icon, name, act: () => onAsk(words) })),
        ].map(({ icon, name, act }) => (
          <li key={name}>
            <button type="button" disabled={!free} onClick={act}>
              {icon} {name}
            </button>
          </li>
        ))}
      </ul>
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

/** What is being said right now. The newest words stay in view. */
function CallWords({ you, lilt }: { you: string; lilt: string }) {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    box.current!.scrollTop = box.current!.scrollHeight;
  }, [you, lilt]);
  return (
    <div className="rest" ref={box}>
      {you.trim() ? <p className="yours">{you}</p> : null}
      {lilt.trim() ? <p className="say">{lilt}</p> : null}
    </div>
  );
}
