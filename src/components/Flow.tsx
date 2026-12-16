const WIDE = 600;
const HIGH = 180;
const LINES = 11;

/** One string at one moment of its swing, as on the first page. */
function string(at: number, shift: number, swing: number): string {
  const points = Array.from({ length: 61 }, (_, index) => {
    const x = index / 60;
    const y = HIGH / 2 + Math.sin(x * 7.4 + shift) * swing * (0.55 + 0.45 * x) + at * 26 * Math.sin(x * 4.6 + shift * 1.7) + at * 5;
    return `${(x * WIDE).toFixed(1)} ${y.toFixed(1)}`;
  });
  return `M${points.join("L")}`;
}

/** Lines that flow. Only decoration: it measures nothing, and is not drawn like a chart. */
export const Flow = () => (
  <svg className="flow" viewBox={`0 0 ${WIDE} ${HIGH}`} aria-hidden="true">
    {[[0.2, 44], [1.5, 34], [3.1, 40]].map(([shift, swing], band) => (
      <g key={band} data-band={band}>
        {Array.from({ length: LINES }, (_, line) => (
          <path key={line} d={string((line / (LINES - 1)) * 2 - 1, shift, swing)} />
        ))}
      </g>
    ))}
  </svg>
);

const THREADS = 30;

/** One thread of the ribbon. Each is a little later than the one before, so they drift apart and gather. */
function thread(at: number): string {
  const points = Array.from({ length: 61 }, (_, index) => {
    const x = index / 60;
    const y = HIGH / 2 + Math.sin(x * 5.4 + at * 1.15 + 0.6) * 50 * (0.55 + 0.45 * Math.sin(Math.PI * x)) + at * 22 * Math.sin(x * 3 + 1);
    return `${(x * WIDE).toFixed(1)} ${y.toFixed(1)}`;
  });
  return `M${points.join("L")}`;
}

/** Before the first word: one soft ribbon, slowly moving. In a private conversation it is still and without colour. Only decoration. */
export const Ribbon = ({ quiet }: { quiet: boolean }) => (
  <svg className="flow ribbon" data-quiet={quiet} viewBox={`0 0 ${WIDE} ${HIGH}`} aria-hidden="true">
    <linearGradient id="ribbon" gradientUnits="userSpaceOnUse" x1="0" x2={WIDE}>
      <stop offset="0.12" /><stop offset="0.5" /><stop offset="0.88" />
    </linearGradient>
    {Array.from({ length: THREADS }, (_, line) => {
      const at = (line / (THREADS - 1)) * 2 - 1;
      return <path key={line} d={thread(at)} stroke="url(#ribbon)" style={{ opacity: Number((0.75 - 0.35 * Math.abs(at)).toFixed(2)), animationDelay: `${(-line * 0.22).toFixed(2)}s` }} />;
    })}
  </svg>
);

const STRINGS = 6;
const ROUND = 48; // How long one wave is. Moving by exactly this much goes round without a seam.

/** One string of the small wave. Those in the middle swing less, so all of them meet at the still places. */
const small = (at: number) =>
  `M${Array.from({ length: 49 }, (_, index) => `${index * 3 - ROUND} ${(12 + at * 8 * Math.sin((index / 16) * Math.PI * 2)).toFixed(2)}`).join("L")}`;

/** Sennie at work: a few of the same lines, flowing. Each goes at its own speed, so they gather and drift apart. Only decoration. */
export const Strings = () => (
  <svg className="strings" viewBox="0 0 48 24" aria-hidden="true">
    <linearGradient id="strings" gradientUnits="userSpaceOnUse" x1="0" x2={ROUND / 2} spreadMethod="reflect">
      <stop offset="0.1" /><stop offset="0.5" /><stop offset="0.9" />
    </linearGradient>
    {Array.from({ length: STRINGS }, (_, line) => (
      <path key={line} d={small((line / (STRINGS - 1)) * 2 - 1)} stroke="url(#strings)" style={{ animationDuration: `${(2.6 + line * 0.22).toFixed(2)}s` }} />
    ))}
  </svg>
);
