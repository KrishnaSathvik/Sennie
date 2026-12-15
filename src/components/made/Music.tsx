"use client";

import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { PauseIcon, PlayIcon } from "@/components/icons";
import type { Creation, Music, State } from "@/lib/blocks";
import { fileName, Performance, saveFile, strike, toWav } from "@/lib/client/band";
import { TableContext, useKept } from "@/lib/client/use-made";
import { useMicOpen } from "@/lib/client/one-sound";
import { usePlayer } from "@/lib/client/player";
import { dateLabel } from "@/lib/client/when";
import { record, type Recording } from "@/lib/client/voice";
import { formatMetric } from "@/lib/metrics";
import { barsIn, isRounded, noteName, sharpsIn, toAbc, toMidi, written } from "@/lib/score";

const BARS_SHOWN = 4;
/** Which color a part has: right hand or lead, left hand, then the rest. */
const paint = (block: Music, part: number) => (block.tracks[part].hand === "left" ? 1 : block.tracks[part].hand === "right" ? 0 : part % 4);

export function MusicView({ item, block }: { item: Creation; block: Music }) {
  const [state, keep] = useKept(item);
  const { versions, onTry, sends } = useContext(TableContext);
  const micTaken = useMicOpen();
  const { stop: stopClip } = usePlayer();
  const bars = barsIn(block);
  const tempo = state.tempo ?? block.tempo;
  const muted = useMemo(() => (state.muted ?? []).filter((part) => part < block.tracks.length), [state.muted, block]);
  const loop = state.loop && state.loop[0] < bars ? ([state.loop[0], Math.min(state.loop[1], bars - 1)] as [number, number]) : null;
  const [playing, setPlaying] = useState<Performance | null>(null);
  const [view, setView] = useState<"keys" | "sheet">("keys");
  const [page, setPage] = useState(loop?.[0] ?? 0);
  const [tray, setTray] = useState<"repeat" | "save" | null>(null);
  const [trying, setTrying] = useState<"getting ready" | "counting in" | "recording" | "denied" | null>(null);
  const recording = useRef<Recording | null>(null);
  /** Goes up with every try and every end of one, so that a microphone that opens too late is closed again. */
  const round = useRef(0);
  const run = useRef<Performance | null>(null);

  useEffect(
    () => () => {
      round.current++;
      run.current?.stop();
      recording.current?.cancel();
    },
    [],
  );

  async function play(from?: number, plan: State = {}) {
    stopClip();
    const next = { tempo, muted, loop, ...plan };
    const started: Performance | null = await Performance.start(block, { tempo: next.tempo, muted: next.muted, loop: next.loop ?? null, from }, (): void => {
      run.current = null;
      setPlaying(null);
      // Only the natural end gets here with the last beat played, and a repeat never ends by itself.
      if (!next.loop && started && started.position() >= bars * block.beats - block.beats) keep({}, true);
    }).catch(() => null); // Something is being recorded, so nothing plays.
    if (!started) return;
    run.current = started;
    setPlaying(started);
    if (!item.used) keep({});
  }
  const stop = () => run.current?.stop();

  /** Changes a setting. If it is playing, it goes on from the same place. */
  function set(next: State) {
    keep(next);
    if (!run.current || trying) return;
    const at = next.loop ? next.loop[0] * block.beats : Math.max(0, run.current.position());
    void play(at, next);
  }

  async function startTry() {
    stop();
    stopClip();
    setTrying("getting ready");
    const mine = ++round.current;
    const current = () => mine === round.current;
    try {
      // The browser is asked to change nothing: volume levelling would ruin the notes.
      const opened = await record(true);
      if (!current()) return opened.cancel();
      recording.current = opened;
    } catch (error) {
      console.error("mic", error);
      if (current()) setTrying("denied");
      return;
    }
    setTrying("counting in");
    // Only the count can be heard, so the recording holds nothing but them.
    const guide = await Performance.start(block, { tempo, muted, loop: null, from: loop ? loop[0] * block.beats : 0, countIn: true, silent: true }, () => {
      run.current = null;
      setPlaying(null);
    });
    if (!current()) return guide.stop();
    run.current = guide;
    setPlaying(guide);
    window.setTimeout(() => setTrying((now) => (now === "counting in" ? "recording" : now)), (block.beats * 60_000) / tempo);
  }
  async function endTry(send: boolean) {
    round.current++;
    const active = recording.current;
    recording.current = null;
    stop();
    setTrying(null);
    if (!active) return;
    if (!send) return active.cancel();
    const { blob, seconds, peaks } = await active.stop();
    if (!item.used) keep({});
    onTry?.(item.id, { id: crypto.randomUUID(), kind: "audio", type: blob.type, seconds, peaks, blob, url: URL.createObjectURL(blob), originalSound: true });
  }

  const heard = block.tracks.filter((_, part) => !muted.includes(part));
  const where = loop ? (loop[0] === loop[1] ? `bar ${loop[0] + 1}` : `bars ${loop[0] + 1} to ${loop[1] + 1}`) : "all of it";
  const tries = versions(item.root).flatMap((each) => each.tries).sort((a, b) => a.at.localeCompare(b.at));
  const flats = sharpsIn(block.key) < 0;

  return (
    <>
      <div className="seg small" role="group" aria-label="How to show it">
        <button type="button" aria-pressed={view === "keys"} onClick={() => setView("keys")}>
          Keys
        </button>
        <button type="button" aria-pressed={view === "sheet"} onClick={() => setView("sheet")} disabled={written(block).length === 0}>
          {block.tracks.some((track) => track.instrument === "guitar") ? "Sheet and tab" : "Sheet music"}
        </button>
      </div>

      {view === "keys" ? (
        <Roll block={block} muted={muted} loop={loop} bars={bars} page={page} onPage={setPage} playing={playing} flats={flats} onStart={(bar) => !trying && void play(bar * block.beats)} />
      ) : (
        <Sheet block={block} parts={written(block).filter((part) => !muted.includes(part))} playing={playing} />
      )}

      {trying && trying !== "denied" ? (
        <div className="trying">
          <p role="status">
            <b>{trying === "recording" ? "Recording" : trying === "counting in" ? `Counting in ${block.beats}` : "Getting the microphone"}</b>
            <span>
              {heard.map((track) => track.name).join(" and ")}, {where}, at {tempo}
            </span>
          </p>
          <div className="acts">
            <button className="btn" type="button" disabled={trying !== "recording"} onClick={() => void endTry(true)}>
              {sends ? "Done, send it" : "Done"}
            </button>
            <button className="btn quiet" type="button" onClick={() => void endTry(false)}>
              Discard
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="transport">
            <button className={playing ? "play on" : "play"} type="button" aria-label={playing ? "Stop" : `Play ${block.title}`} onClick={() => (playing ? stop() : void play())}>
              {playing ? <PauseIcon /> : <PlayIcon />}
            </button>
            <label className="speed">
              <span>
                <b>{tempo}</b> beats a minute{tempo === block.tempo ? "" : `, written at ${block.tempo}`}
              </span>
              <input type="range" min={30} max={Math.max(200, block.tempo)} step={1} value={tempo} onChange={(event) => set({ tempo: Number(event.target.value) })} />
            </label>
          </div>

          {block.tracks.length > 1 ? (
            <div className="parts" role="group" aria-label="Parts you hear">
              {block.tracks.map((track, part) => (
                <button
                  key={part}
                  type="button"
                  data-paint={paint(block, part)}
                  aria-pressed={!muted.includes(part)}
                  disabled={heard.length === 1 && !muted.includes(part)}
                  onClick={() => set({ muted: muted.includes(part) ? muted.filter((each) => each !== part) : [...muted, part] })}
                >
                  {track.name}
                </button>
              ))}
            </div>
          ) : null}

          <div className="under">
            <button type="button" aria-expanded={tray === "repeat"} onClick={() => setTray(tray === "repeat" ? null : "repeat")}>
              {loop ? `Repeating ${where}` : "Repeat a part"}
            </button>
            {onTry ? (
              <button type="button" disabled={micTaken} onClick={() => void startTry()}>
                Record my try
              </button>
            ) : null}
            <button type="button" aria-expanded={tray === "save"} onClick={() => setTray(tray === "save" ? null : "save")}>
              Download
            </button>
          </div>
          {trying === "denied" ? (
            <p className="problem small" role="alert">
              The microphone is off. Allow it in your browser’s settings, then try again.
            </p>
          ) : null}
          {tray === "repeat" ? <Repeat bars={bars} loop={loop} onChange={(next) => set({ loop: next })} /> : null}
          {tray === "save" ? <Save block={block} tempo={tempo} muted={muted} /> : null}
        </>
      )}

      {tries.length > 0 ? (
        <div className="tries">
          <b>Your tries</b>
          <ul>
            {tries.slice(-4).map((one, index) => (
              <li key={index}>
                <span>{dateLabel(one.at)}</span>
                <span>{one.timingMs === null ? "Kept" : `Notes usually early or late by about ${formatMetric("timing_deviation", one.timingMs)}`}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </>
  );
}

function Repeat({ bars, loop, onChange }: { bars: number; loop: [number, number] | null; onChange: (loop: [number, number] | null) => void }) {
  const [from, to] = loop ?? [0, bars - 1];
  const options = Array.from({ length: bars }, (_, bar) => (
    <option key={bar} value={bar}>
      {bar + 1}
    </option>
  ));
  return (
    <div className="tray">
      <label>
        From bar{" "}
        <select value={from} onChange={(event) => onChange([Number(event.target.value), Math.max(to, Number(event.target.value))])}>
          {options}
        </select>
      </label>
      <label>
        to bar{" "}
        <select value={to} onChange={(event) => onChange([Math.min(from, Number(event.target.value)), Number(event.target.value)])}>
          {options}
        </select>
      </label>
      {loop ? (
        <button className="link" type="button" onClick={() => onChange(null)}>
          Play it all
        </button>
      ) : null}
    </div>
  );
}

function Save({ block, tempo, muted }: { block: Music; tempo: number; muted: number[] }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  async function sound() {
    setBusy(true);
    setFailed(false);
    try {
      saveFile(await toWav(block, { tempo, muted, loop: null }), fileName(block.title, "wav"));
    } catch (error) {
      console.error("wav", error);
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="tray">
      <button className="btn quiet" type="button" onClick={() => saveFile(new Blob([toMidi(block, tempo)], { type: "audio/midi" }), fileName(block.title, "mid"))}>
        Notes (MIDI)
      </button>
      <button className="btn quiet" type="button" disabled={busy} onClick={() => void sound()}>
        {busy ? "Saving…" : "Sound (WAV)"}
      </button>
      <p className="soft small">The sound has the speed and parts you chose.</p>
      {failed ? <p className="problem small" role="alert">That did not work. Try again.</p> : null}
    </div>
  );
}

// The notes over time, above a keyboard ------------------------------------------

type RollProps = {
  block: Music;
  muted: number[];
  loop: [number, number] | null;
  bars: number;
  page: number;
  onPage: (bar: number) => void;
  playing: Performance | null;
  flats: boolean;
  onStart: (bar: number) => void;
};

const BLACK = [1, 3, 6, 8, 10];
const isBlack = (midi: number) => BLACK.includes(midi % 12);

function Roll({ block, muted, loop, bars, page, onPage, playing, flats, onStart }: RollProps) {
  const pitched = useMemo(() => block.tracks.flatMap((track, part) => (track.instrument === "drums" ? [] : track.notes.map((note) => ({ note, part })))), [block]);
  const drums = useMemo(() => block.tracks.flatMap((track, part) => (track.instrument === "drums" ? track.notes.map((note) => ({ note, part })) : [])), [block]);
  // At least two octaves, so it looks like a keyboard.
  const [low, high] = useMemo(() => {
    const all = pitched.map(({ note }) => note[0]);
    if (all.length === 0) return [0, -1];
    // From a C or an F up to an E or a B, where the black keys leave a gap.
    let from = Math.min(...all);
    while (![0, 5].includes(from % 12)) from--;
    let to = Math.max(...all, from + 23);
    while (![4, 11].includes(to % 12)) to++;
    return [from, to];
  }, [pitched]);
  const line = useRef<SVGLineElement>(null);
  const keys = useRef<HTMLDivElement>(null);
  const first = Math.min(Math.floor(page / BARS_SHOWN) * BARS_SHOWN, Math.max(0, bars - 1));
  const shown = Math.min(BARS_SHOWN, bars);
  const from = first * block.beats;
  const width = shown * block.beats;

  useEffect(() => {
    const lit = new Map<number, HTMLElement>();
    const clear = () => lit.forEach((key) => key.removeAttribute("data-lit"));
    if (!playing) return line.current?.setAttribute("visibility", "hidden");
    let frame = 0;
    const draw = () => {
      const at = playing.position();
      if (line.current) {
        const x = String(((at - from) / width) * 100);
        line.current.setAttribute("x1", x);
        line.current.setAttribute("x2", x);
        line.current.setAttribute("visibility", at >= from && at <= from + width ? "visible" : "hidden");
      }
      const bar = Math.floor(Math.max(0, at) / block.beats);
      if (bar < bars && (bar < first || bar >= first + BARS_SHOWN)) onPage(bar);
      clear();
      lit.clear();
      for (const { note, part } of pitched) {
        if (note[1] > at || note[1] + note[2] <= at || muted.includes(part)) continue;
        const key = keys.current?.querySelector<HTMLElement>(`[data-midi="${note[0]}"]`);
        if (!key) continue;
        key.setAttribute("data-lit", String(paint(block, part)));
        lit.set(note[0], key);
      }
      frame = requestAnimationFrame(draw);
    };
    draw();
    return () => {
      cancelAnimationFrame(frame);
      clear();
    };
  }, [playing, pitched, muted, block, from, width, first, bars, onPage]);

  const rows = Math.max(1, high - low + 1);
  const row = 100 / rows;
  const chords = block.chords.filter((chord) => chord.beat >= from && chord.beat < from + width);
  return (
    <div className="roll">
      <div className="bar-names">
        {Array.from({ length: shown }, (_, index) => first + index).map((bar) =>
          bar < bars ? (
            <button key={bar} type="button" data-in={loop ? bar >= loop[0] && bar <= loop[1] : undefined} aria-label={`Play from bar ${bar + 1}`} onClick={() => onStart(bar)}>
              {bar + 1}
              {chords.filter((chord) => Math.floor(chord.beat / block.beats) === bar).map((chord) => (
                <em key={chord.beat}>{chord.name}</em>
              ))}
            </button>
          ) : (
            <span key={bar} />
          ),
        )}
      </div>
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" role="img" aria-label={`${block.tracks.map((track) => track.name).join(", ")}. ${bars} bars, ${block.tracks.reduce((sum, track) => sum + track.notes.length, 0)} notes.`}>
        {Array.from({ length: width + 1 }, (_, beat) => (
          <line key={beat} className={beat % block.beats === 0 ? "bar" : "beat"} x1={(beat / width) * 100} x2={(beat / width) * 100} y1={0} y2={100} />
        ))}
        {pitched
          .filter(({ note }) => note[1] < from + width && note[1] + note[2] > from)
          .map(({ note: [midi, start, length], part }, index) => {
            const left = Math.max(0, ((start - from) / width) * 100);
            const right = Math.min(100, ((start + length - from) / width) * 100);
            return <rect key={index} data-paint={paint(block, part)} data-off={muted.includes(part)} x={left} width={Math.max(0.6, right - left - 0.35)} y={(high - midi) * row + row * 0.08} height={row * 0.84} />;
          })}
        {drums
          .filter(({ note }) => note[1] >= from && note[1] < from + width)
          .map(({ note: [midi, start], part }, index) => {
            const y = midi <= 36 ? 88 : midi <= 40 ? 60 : midi <= 46 ? 30 : 10;
            return <rect key={`d${index}`} data-paint={paint(block, part)} data-off={muted.includes(part)} className="hit" x={((start - from) / width) * 100} width={0.9} y={pitched.length ? 94 : y} height={pitched.length ? 5 : 8} />;
          })}
        <line ref={line} className="now" y1={0} y2={100} visibility="hidden" />
      </svg>
      {pitched.length > 0 ? (
        <div className="keys" ref={keys} role="group" aria-label="Keyboard. Tap a key to hear it." style={{ "--whites": Array.from({ length: rows }, (_, i) => low + i).filter((midi) => !isBlack(midi)).length } as React.CSSProperties}>
          {Array.from({ length: rows }, (_, index) => low + index).map((midi) => (
            <button key={midi} type="button" tabIndex={-1} data-midi={midi} className={isBlack(midi) ? "black" : undefined} aria-label={noteName(midi, flats)} onPointerDown={() => void strike("piano", [midi])}>
              {midi % 12 === 0 ? <small>{noteName(midi)}</small> : null}
            </button>
          ))}
        </div>
      ) : null}
      {bars > BARS_SHOWN ? (
        <div className="pages">
          <button type="button" disabled={first === 0} onClick={() => onPage(first - BARS_SHOWN)}>
            Earlier bars
          </button>
          <span className="soft small">
            Bars {first + 1} to {Math.min(bars, first + BARS_SHOWN)} of {bars}
          </span>
          <button type="button" disabled={first + BARS_SHOWN >= bars} onClick={() => onPage(first + BARS_SHOWN)}>
            Later bars
          </button>
        </div>
      ) : null}
    </div>
  );
}

/** Sheet music, drawn on this phone from the same notes. Each guitar is on its own, above its strings. */
function Sheet({ block, parts, playing }: { block: Music; parts: number[]; playing: Performance | null }) {
  const guitars = parts.filter((part) => block.tracks[part].instrument === "guitar");
  const others = parts.filter((part) => !guitars.includes(part));
  const groups = [others, ...guitars.map((part) => [part])].filter((group) => group.length > 0);
  return (
    <div className="paper">
      {groups.map((group) => (
        <div key={group.join()}>
          {groups.length > 1 && group.length === 1 ? <p className="soft small">{block.tracks[group[0]].name}</p> : null}
          <Staves block={block} which={group.join()} playing={playing} />
        </div>
      ))}
      {isRounded(block) ? <p className="soft small">Written to the nearest sixteenth note. What you hear is exact.</p> : null}
      {block.tracks.some((track) => track.instrument === "drums") ? <p className="soft small">Drums are played but not written.</p> : null}
    </div>
  );
}

function Staves({ block, which, playing }: { block: Music; which: string; playing: Performance | null }) {
  const paper = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    let frame = 0;
    const chosen = which.split(",").map(Number);
    const guitar = block.tracks[chosen[0]].instrument === "guitar";
    import("abcjs")
      .then(({ default: abcjs }) => {
        if (!active || !paper.current) return;
        const width = paper.current.clientWidth;
        // The library loses the strings when it breaks lines itself, so a guitar gets its breaks from us.
        const busiest = Math.max(...barCounts(block, chosen[0]));
        const inLine = Math.max(1, Math.min(4, Math.floor(width / (60 + busiest * 24))));
        const drawn = abcjs.renderAbc(paper.current, toAbc(block, chosen, guitar ? inLine : undefined), {
          responsive: "resize",
          add_classes: true,
          staffwidth: Math.max(280, width / 1.1),
          scale: 1.1,
          paddingleft: 0,
          paddingright: 0,
          ...(guitar ? { tablature: [{ instrument: "guitar", label: "", tuning: ["E,", "A,", "D", "G", "B", "e"] }] } : { wrap: { minSpacing: 1.6, maxSpacing: 2.8, preferredMeasuresPerLine: 2 } }),
        });
        if (!playing) return;
        // Beats to the notes on paper, so they light up as they sound.
        const events = new abcjs.TimingCallbacks(drawn[0], { qpm: block.tempo }).noteTimings.filter((event) => event.type === "event");
        let lit: Element[] = [];
        const draw = () => {
          const ms = (playing.position() * 60_000) / block.tempo;
          const event = events.findLast((each) => each.milliseconds <= ms + 1);
          const next = (event?.elements ?? []).flat() as unknown as Element[];
          if (next[0] !== lit[0]) {
            lit.forEach((element) => element.classList.remove("lit"));
            next.forEach((element) => element.classList.add("lit"));
            lit = next;
          }
          frame = requestAnimationFrame(draw);
        };
        draw();
      })
      .catch((error) => {
        console.error("sheet", error);
        if (active) setFailed(true);
      });
    return () => {
      active = false;
      cancelAnimationFrame(frame);
    };
  }, [block, which, playing]);
  return failed ? <p className="problem small" role="alert">The sheet music did not load. The keys still work.</p> : <div ref={paper} />;
}

/** How many notes start in each bar. */
const barCounts = (block: Music, part: number) =>
  Array.from({ length: barsIn(block) }, (_, bar) => new Set(block.tracks[part].notes.filter((note) => Math.floor(note[1] / block.beats) === bar).map((note) => note[1])).size);
