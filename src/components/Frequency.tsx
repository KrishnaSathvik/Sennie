"use client";

import { useEffect, useRef } from "react";
import { onTheme } from "@/lib/client/theme";

type Band = { lean: number; turn: number; waves: number; swing: number; lines: number; colour: number };

/** Three strings round a sphere. A string that sounds has still places and swells, and every line here is one moment of its swing. */
const BANDS: Band[] = [
  { lean: 0.5, turn: 0.42, waves: 2, swing: 0.78, lines: 34, colour: 0 },
  { lean: 1.25, turn: -0.7, waves: 3, swing: 0.62, lines: 30, colour: 2 },
  { lean: -0.7, turn: 1.05, waves: 2, swing: 0.7, lines: 30, colour: 1 },
];
const COLOURS = { light: ["#e0723e", "#9a82d2", "#4c67cc"], dark: ["#f39468", "#bca8ee", "#8299f6"] }; // Warm, between, cool.
const DEPTH = [0.1, 0.19, 0.34, 0.54, 0.74]; // From the far side to the near one.
const STEPS = 180;
const START = 8;

const COS = Float64Array.from({ length: STEPS + 1 }, (_, i) => Math.cos((i / STEPS) * Math.PI * 2));
const SIN = Float64Array.from({ length: STEPS + 1 }, (_, i) => Math.sin((i / STEPS) * Math.PI * 2));

/** The picture on the first page: sound going round, in thin lines. Only decoration. */
export function Frequency() {
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const element = canvas.current!;
    const pen = element.getContext("2d")!;
    const still = matchMedia("(prefers-reduced-motion: reduce)");
    const swing = new Float64Array(STEPS + 1);
    const twist = new Float64Array(STEPS + 1);
    const sway = new Float64Array(STEPS + 1);
    let colours = COLOURS.light;
    let frame = 0;

    function band({ lean, turn, waves, swing: wide, lines, colour }: Band, n: number, t: number, middle: number, radius: number) {
      const count = Math.round(lines * Math.min(1, Math.max(0.45, radius / 200))); // Fewer when it is small, or they run together.
      const tilt = lean + 0.12 * Math.sin(t * 0.11 + n * 2);
      const round = turn + t * 0.03 * (n % 2 ? 1 : -1);
      const [ct, st, cr, sr] = [Math.cos(tilt), Math.sin(tilt), Math.cos(round), Math.sin(round)];
      const loud = wide * (0.82 + 0.18 * Math.sin(t * 0.5 + n * 1.9));
      for (let i = 0; i <= STEPS; i++) {
        const a = (i / STEPS) * Math.PI * 2;
        const wave = waves * a + t * 0.2 + n;
        swing[i] = loud * Math.sin(wave) * (0.8 + 0.2 * Math.sin(a + t * 0.3 + n));
        twist[i] = loud * 0.13 * Math.cos(wave); // Keeps the lines apart where the string rests, so they turn over there and do not meet in a point.
        sway[i] = 0.2 * Math.sin(2 * a - t * 0.17 + n * 1.3) + 0.07 * Math.sin(5 * a + t * 0.4);
      }
      const layers = DEPTH.map(() => new Path2D());
      for (let line = 0; line < count; line++) {
        const place = (line / (count - 1)) * 2 - 1;
        const bow = Math.cos((place * Math.PI) / 2);
        let on = -1;
        let px = 0;
        let py = 0;
        for (let i = 0; i <= STEPS; i++) {
          const up = place * swing[i] + bow * twist[i] + sway[i];
          const flat = Math.cos(up);
          const x = flat * COS[i];
          const y = Math.sin(up);
          const z = flat * SIN[i];
          const leaned = y * ct - z * st;
          const near = y * st + z * ct;
          const sx = middle + (x * cr - leaned * sr) * radius;
          const sy = middle - (x * sr + leaned * cr) * radius;
          if (i > 0) {
            const layer = Math.min(DEPTH.length - 1, Math.floor(((near + 1) / 2) * DEPTH.length));
            // One long stroke for as long as it stays at the same depth. Thousands of short ones are slow to draw.
            if (layer !== on) layers[(on = layer)].moveTo(px, py);
            layers[layer].lineTo(sx, sy);
          }
          px = sx;
          py = sy;
        }
      }
      const dx = Math.cos(round + 0.4) * radius;
      const dy = -Math.sin(round + 0.4) * radius;
      const along = pen.createLinearGradient(middle - dx, middle - dy, middle + dx, middle + dy);
      along.addColorStop(0.45, colours[colour]);
      along.addColorStop(0.95, colours[(colour + 1) % 3]);
      pen.strokeStyle = along;
      layers.forEach((layer, index) => {
        pen.globalAlpha = DEPTH[index];
        pen.stroke(layer);
      });
    }

    function draw(now: number) {
      const size = element.clientWidth;
      if (!size) return;
      const density = Math.min(devicePixelRatio || 1, 2);
      const pixels = Math.round(size * density);
      if (element.width !== pixels) element.width = element.height = pixels;
      pen.setTransform(density, 0, 0, density, 0, 0);
      pen.clearRect(0, 0, size, size);
      pen.lineWidth = size > 420 ? 0.9 : 0.7;
      pen.lineJoin = "round";
      const t = START + (still.matches ? 0 : now / 1000);
      BANDS.forEach((each, n) => band(each, n, t, size / 2, size * 0.49));
    }

    const loop = (now: number) => {
      draw(now);
      frame = requestAnimationFrame(loop);
    };
    function begin() {
      cancelAnimationFrame(frame);
      const chosen = document.documentElement.dataset.theme;
      const dark = chosen ? chosen === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
      colours = dark ? COLOURS.dark : COLOURS.light;
      if (still.matches) draw(0);
      else frame = requestAnimationFrame(loop); // Stops by itself while the page is out of sight.
    }
    begin();
    const resized = new ResizeObserver(() => still.matches && draw(0));
    resized.observe(element);
    const unthemed = onTheme(begin);
    still.addEventListener("change", begin);
    return () => {
      cancelAnimationFrame(frame);
      resized.disconnect();
      unthemed();
      still.removeEventListener("change", begin);
    };
  }, []);

  return (
    <div className="frequency" aria-hidden="true">
      <canvas ref={canvas} />
    </div>
  );
}
