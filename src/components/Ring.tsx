"use client";

import { useEffect, useRef } from "react";
import { onTheme } from "@/lib/client/theme";

export type RingMode = "idle" | "listening" | "thinking" | "replying" | "problem" | "rest";

const N = 180;
const ease = (from: number, to: number, share: number) => from + (to - from) * share;

/** Evens out a line of loudness readings so the ring bends instead of spiking. */
function soften(levels: Float32Array, out: Float32Array) {
  for (let i = 0; i < N; i++) {
    let sum = 0;
    let weight = 0;
    for (let j = -14; j <= 14; j += 2) {
      const k = Math.abs(i + j);
      if (k >= N) continue;
      const g = Math.exp((-j * j) / 70);
      sum += levels[k] * g;
      weight += g;
    }
    out[i] = sum / weight;
  }
}

const MOOD: Record<RingMode, { size: number; wobble: number; braid: number; you: number; lilt: number }> = {
  idle: { size: 1, wobble: 4.6, braid: 0, you: 0.28, lilt: 0.28 },
  listening: { size: 1, wobble: 2.2, braid: 0, you: 1, lilt: 0 },
  thinking: { size: 0.7, wobble: 0.6, braid: 1, you: 0, lilt: 0 },
  replying: { size: 0.94, wobble: 2.2, braid: 0, you: 0, lilt: 1 },
  problem: { size: 0.85, wobble: 1, braid: 0, you: 0, lilt: 0 },
  rest: { size: 0.8, wobble: 4, braid: 0, you: 0.12, lilt: 0.12 },
};

/**
 * Where the ring is and how it moves. The page leaves a place for it, marked data-ring, so it can never cover words or
 * buttons at any size. Beside the messages that place is the microphone itself.
 */
function target(mode: RingMode, canvas: HTMLElement) {
  const { size, ...mood } = MOOD[mode];
  const area = canvas.getBoundingClientRect();
  const spot = canvas.parentElement!.querySelector("[data-ring]");
  if (!spot) return { x: area.width / 2, y: area.height / 2, r: 0, ...mood };
  const box = spot.getBoundingClientRect();
  const round = spot.getAttribute("data-ring") === "mic";
  const free = Math.min(box.width, box.height) / 2;
  const most = Math.min(Math.min(area.width, 620) * 0.26, area.height * 0.2) * size;
  const r = round ? free + 8 : Math.min(most, free / 1.08); // At rest it reaches a little past its radius.
  return { x: box.left - area.left + box.width / 2, y: box.top - area.top + box.height / 2, r: r < 20 ? 0 : r, ...mood };
}

/** Two voices share the circle: orange is the person, blue is Lilt. Loudness enters at the top and travels down both sides. */
export function Ring({ mode, level }: { mode: RingMode; level?: React.RefObject<() => number> }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const now = useRef(mode);
  const redraw = useRef<() => void>(() => {});

  useEffect(() => {
    now.current = mode;
    redraw.current();
  }, [mode]);

  useEffect(() => {
    const element = canvas.current!;
    const pen = element.getContext("2d")!;
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const heard = { you: new Float32Array(N), lilt: new Float32Array(N) };
    const smooth = { you: new Float32Array(N), lilt: new Float32Array(N) };
    const colour = { you: "", lilt: "" };
    let ring: ReturnType<typeof target> | null = null;
    let loud = 0;
    let owed = 0;
    let last = performance.now();
    let frame = 0;

    function readColours() {
      const probe = document.createElement("i");
      element.after(probe);
      for (const who of ["you", "lilt"] as const) {
        probe.style.color = `var(--${who})`;
        colour[who] = getComputedStyle(probe).color;
      }
      probe.remove();
    }

    function line(who: "you" | "lilt", t: number, trail: number, live: number) {
      const { x, y, r, wobble, braid } = ring!;
      const side = who === "you" ? 1 : -1;
      const scale = r / 96;
      const levels = smooth[who];
      pen.beginPath();
      for (let k = 0; k <= 240; k++) {
        const a = (k / 240) * Math.PI * 2;
        const at = Math.min(N - 2, ((1 - Math.cos(a)) / 2) * (N - 30) + trail * 3);
        const j = Math.floor(at);
        const level = ease(levels[j], levels[j + 1], at - j);
        const rest = wobble * (0.5 * Math.sin(2 * a + t * 0.45 * side + side) + 0.6 * Math.sin(3 * a - t * 0.5 * side + side * 1.4 + trail * 0.25));
        const wind = braid * side * (4.2 * Math.sin(3 * a + t * 1.9) + 2.2 * Math.sin(5 * a - t * 1.2));
        const talk = level * (40 + trail * 11) * live * (0.74 + 0.26 * Math.sin(5 * a + t * 1.1 + trail * 0.5));
        const q = r + scale * (rest * (1 + trail * 0.2) + wind + talk + trail * 2.6 * live);
        pen[k ? "lineTo" : "moveTo"](x + Math.cos(a - Math.PI / 2) * q, y + Math.sin(a - Math.PI / 2) * q);
      }
      pen.closePath();
    }

    function draw(time: number) {
      if (!element.isConnected) return; // Leaving the page.
      const step = Math.min(0.05, (time - last) / 1000);
      last = time;
      const w = element.clientWidth;
      const h = element.clientHeight;
      const density = Math.min(devicePixelRatio || 1, 2);
      if (element.width !== Math.round(w * density) || element.height !== Math.round(h * density)) {
        element.width = Math.round(w * density);
        element.height = Math.round(h * density);
      }

      const state = now.current;
      const speaking = state === "listening" || state === "replying";
      const want = still ? 0 : speaking ? (level?.current() ?? 0) : state === "thinking" ? 0.03 + 0.03 * Math.sin(time / 480) : 0;
      loud += (want - loud) * (1 - Math.exp(-step * (want > loud ? 22 : 8)));
      for (owed += step; owed > 1 / 75; owed -= 1 / 75) {
        for (const who of ["you", "lilt"] as const) {
          const levels = heard[who];
          levels.copyWithin(1, 0);
          levels[0] = levels[1] + (((state === "replying") === (who === "lilt") ? loud : 0) - levels[1]) * 0.3;
        }
      }

      const goal = target(state, element);
      const share = ring && !still ? 1 - Math.exp(-step * 6.5) : 1;
      const from = ring ?? goal;
      ring = { ...goal };
      for (const key of Object.keys(goal) as (keyof typeof goal)[]) ring[key] = ease(from[key], goal[key], share);

      pen.setTransform(density, 0, 0, density, 0, 0);
      pen.clearRect(0, 0, w, h);
      pen.lineJoin = "round";
      soften(heard.you, smooth.you);
      soften(heard.lilt, smooth.lilt);
      const t = still ? 2 : time / 1000;
      for (const who of ring.lilt > ring.you ? (["you", "lilt"] as const) : (["lilt", "you"] as const)) {
        const live = ring[who];
        pen.strokeStyle = pen.fillStyle = colour[who];
        for (let echo = 5; echo > 0 && live >= 0.02; echo--) {
          line(who, t, echo, live);
          pen.globalAlpha = live * live * [0, 0.5, 0.34, 0.23, 0.15, 0.09][echo];
          pen.lineWidth = 1.1;
          pen.stroke();
        }
        line(who, t, 0, live);
        pen.globalAlpha = 0.07 * live ** 3;
        pen.fill();
        pen.globalAlpha = ease(0.75, 1, live);
        pen.lineWidth = ease(1.7, 2.8, live);
        pen.stroke();
      }
      pen.globalAlpha = 1;
    }

    const loop = (time: number) => {
      draw(time);
      frame = requestAnimationFrame(loop);
    };
    const recolour = () => {
      readColours();
      draw(performance.now());
    };
    readColours();
    if (still) redraw.current = () => draw(performance.now());
    else frame = requestAnimationFrame(loop);
    const resized = new ResizeObserver(() => draw(performance.now()));
    resized.observe(element);
    const unthemed = onTheme(recolour);
    return () => {
      cancelAnimationFrame(frame);
      resized.disconnect();
      unthemed();
      redraw.current = () => {};
    };
  }, [level]);

  return <canvas className="ring-canvas" ref={canvas} aria-hidden="true" />;
}

/** A small still ring with the same folds, for days and voices. */
export function MiniRing({ radius, seed, rough = 0.09 }: { radius: number; seed: number; rough?: number }) {
  const path = (line: number, folds: number) => {
    let d = "";
    for (let k = 0; k <= 60; k++) {
      const a = (k / 60) * Math.PI * 2;
      const q = radius * 0.84 + radius * rough * (0.5 * Math.sin(2 * a + seed + line * 2) + 0.6 * Math.sin(folds * a - seed * 1.7 + line * 2.6));
      d += `${k ? "L" : "M"}${(Math.cos(a) * q).toFixed(1)} ${(Math.sin(a) * q).toFixed(1)}`;
    }
    return <path d={`${d}Z`} />;
  };
  const size = radius * 2;
  return (
    <svg className="ring" width={size} height={size} viewBox={`${-radius} ${-radius} ${size} ${size}`} aria-hidden="true">
      {path(0, 3)}
      {path(1, 4)}
    </svg>
  );
}
