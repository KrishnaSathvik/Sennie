"use client";

import { useEffect, useRef, useState } from "react";
import type { Creation, Tone } from "@/lib/blocks";
import { strike } from "@/lib/client/band";
import { useKept } from "@/lib/client/use-made";
import { takeFloor } from "@/lib/client/one-sound";
import { release, soundWanted, wakeAudio } from "@/lib/client/voice";
import { centsFrom, pitchOf } from "@/lib/pitch-now";
import { noteName } from "@/lib/score";

const CLOSE = 15;

/** Reference notes, and a tuner that listens here on the phone. What it hears is never sent or kept. */
export function ToneView({ item, block }: { item: Creation; block: Tone }) {
  const [, keep] = useKept(item);
  const [note, setNote] = useState(block.notes[0]);
  const [listening, setListening] = useState(false);
  const [denied, setDenied] = useState(false);
  const [off, setOff] = useState<number | null>(null);
  const stop = useRef<() => void>(() => {});
  const aim = useRef(note);
  const here = useRef(true);

  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
      stop.current();
    };
  }, []);

  function choose(midi: number) {
    setNote(midi);
    aim.current = midi;
    void strike("piano", [midi], 0, 2.5);
    if (!item.used) keep({});
  }

  async function listen() {
    setDenied(false);
    try {
      const audio = await wakeAudio();
      const stream = await navigator.mediaDevices.getUserMedia({ audio: soundWanted(true) });
      if (!here.current) return release(stream);
      const source = audio.createMediaStreamSource(stream);
      const analyser = audio.createAnalyser();
      analyser.fftSize = 4096;
      source.connect(analyser);
      const samples = new Float32Array(analyser.fftSize);
      let recent: number[] = [];
      let quiet = 0;
      let good = 0;
      const timer = window.setInterval(() => {
        analyser.getFloatTimeDomainData(samples);
        const hertz = pitchOf(samples, audio.sampleRate);
        if (hertz === null) {
          if (++quiet > 6) {
            recent = [];
            setOff(null);
          }
          good = 0;
          return;
        }
        quiet = 0;
        // The middle of the last few, so one stray reading does not make it jump.
        recent = [...recent.slice(-4), centsFrom(hertz, aim.current)];
        const cents = [...recent].sort((a, b) => a - b)[Math.floor(recent.length / 2)];
        setOff(cents);
        good = Math.abs(cents) <= CLOSE ? good + 1 : 0;
        if (good === 25) keep({}, true); // Held for two seconds.
      }, 80);
      stop.current = () => {
        window.clearInterval(timer);
        source.disconnect();
        release(stream);
        setListening(false);
        setOff(null);
        stop.current = () => {};
      };
      // Anything that starts to sound or record ends this.
      if (!takeFloor(() => stop.current())) return stop.current();
      setListening(true);
    } catch (error) {
      console.error("mic", error);
      setDenied(true);
    }
  }

  const words = off === null ? "Sing or play it" : Math.abs(off) <= CLOSE ? "That’s it" : `${Math.abs(off) > 60 ? "Much t" : Math.abs(off) > 30 ? "T" : "A little t"}oo ${off > 0 ? "high" : "low"}`;
  return (
    <>
      <div className="parts" role="group" aria-label="Notes to hear">
        {block.notes.map((midi) => (
          <button key={midi} type="button" aria-pressed={midi === note} onClick={() => choose(midi)}>
            {noteName(midi)}
          </button>
        ))}
      </div>
      {listening ? (
        <div className="tuner">
          <p role="status">{words}</p>
          <div aria-hidden="true" data-good={off !== null && Math.abs(off) <= CLOSE}>
            <b />
            {off !== null ? <i style={{ left: `${50 + Math.min(100, Math.max(-100, off)) / 2}%` }} /> : null}
          </div>
          <small>
            <span>Too low</span>
            <span>Too high</span>
          </small>
        </div>
      ) : null}
      <div className="acts" style={{ marginTop: 0 }}>
        <button className="btn quiet" type="button" onClick={() => choose(note)}>
          Hear {noteName(note)}
        </button>
        <button className={listening ? "btn quiet" : "btn"} type="button" onClick={() => (listening ? stop.current() : void listen())}>
          {listening ? "Stop listening" : "Check my pitch"}
        </button>
      </div>
      {denied ? <p className="problem small" role="alert">The microphone is off. Allow it in your browser’s settings, then try again.</p> : null}
      <p className="soft small">Any octave counts. This listens on your device only, and nothing is sent or kept.</p>
    </>
  );
}
