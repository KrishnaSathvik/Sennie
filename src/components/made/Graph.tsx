"use client";

import { useMemo, useState } from "react";
import type { Creation, Graph } from "@/lib/blocks";
import { useKept } from "@/lib/client/use-made";
import { formula } from "@/lib/formula";

const POINTS = 200;
const W = 320;
const H = 190;
const LEFT = 42;
const BOTTOM = 24;

export const short = (value: number): string => {
  const size = Math.abs(value);
  if (!Number.isFinite(value)) return "–";
  if (size >= 1e6) return `${(value / 1e6).toLocaleString("en-US", { maximumFractionDigits: 1 })}M`;
  return value.toLocaleString("en-US", { maximumFractionDigits: size >= 100 ? 0 : size >= 1 ? 2 : 3 });
};

/** Round numbers that cover a range, about four of them. */
export function ticks(low: number, high: number, about = 4): number[] {
  const rough = (high - low) / about || 1;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].map((times) => times * power).find((each) => each >= rough * 0.75)!;
  const list: number[] = [];
  for (let at = Math.ceil(low / step - 1e-9) * step; at <= high + step * 1e-6; at += step) list.push(Math.abs(at) < step * 1e-6 ? 0 : at);
  return list;
}

/** Lines and results from formulas, worked out here as the settings move. */
export function GraphView({ item, block }: { item: Creation; block: Graph }) {
  const [state, keep] = useKept(item);
  const values = Object.fromEntries(block.parameters.map((each) => [each.name, Math.min(each.max, Math.max(each.min, state.values?.[each.name] ?? each.value))]));
  const names = block.parameters.map((each) => each.name);
  const results = block.results.map((each) => ({ ...each, value: formula(each.formula, names)(values) }));
  return (
    <>
      {block.lines.length > 0 ? <Lines block={block} values={values} /> : null}
      {results.length > 0 ? (
        <dl className="results" aria-live="polite">
          {results.map((each) => (
            <div key={each.label}>
              <dt>{each.label}</dt>
              <dd>
                {short(each.value)} {each.unit}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
      {block.parameters.map((each) => (
        <label className="speed" key={each.name}>
          <span>
            {each.label} <b>{short(values[each.name])} {each.unit}</b>
          </span>
          <input
            type="range"
            min={each.min}
            max={each.max}
            step={each.step}
            value={values[each.name]}
            onChange={(event) => keep({ values: { ...values, [each.name]: Number(event.target.value) } })}
          />
        </label>
      ))}
    </>
  );
}

function Lines({ block, values }: { block: Graph; values: Record<string, number> }) {
  const { min, max } = block.x;
  const [at, setAt] = useState<number | null>(null);
  const work = useMemo(() => block.lines.map((line) => formula(line.formula, ["x", ...block.parameters.map((each) => each.name)])), [block]);
  const lines = work.map((each) => Array.from({ length: POINTS + 1 }, (_, i) => each({ ...values, x: min + ((max - min) * i) / POINTS })));
  const all = lines.flat().filter(Number.isFinite).sort((a, b) => a - b);
  // A line that shoots off would flatten everything else, so the far ends are left out of the height.
  const [a, b] = [all[Math.floor(all.length * 0.01)] ?? 0, all[Math.ceil(all.length * 0.99) - 1] ?? 1];
  const room = (b - a || Math.abs(a) || 1) * 0.08;
  const [low, high] = [a >= 0 && a < (b - a) * 0.6 ? 0 : a - room, b + room];
  const x = (value: number) => LEFT + ((value - min) / (max - min)) * (W - LEFT - 6);
  const y = (value: number) => H - BOTTOM - ((value - low) / (high - low)) * (H - BOTTOM - 8);
  const path = (points: number[]) => {
    let pen = false;
    return points
      .map((value, i) => {
        const inside = Number.isFinite(value) && value >= low - (high - low) && value <= high + (high - low);
        const part = inside ? `${pen ? "L" : "M"}${x(min + ((max - min) * i) / POINTS).toFixed(1)} ${y(value).toFixed(1)}` : "";
        pen = inside;
        return part;
      })
      .join("");
  };
  const where = at ?? max;
  return (
    <figure className="plot">
      {block.y_label ? <p className="soft small">{block.y_label}</p> : null}
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={`${block.lines.map((line) => line.label).join(" and ")} from ${short(min)} to ${short(max)} ${block.x.label}`}
        onPointerMove={(event) => {
          const box = event.currentTarget.getBoundingClientRect();
          const share = (((event.clientX - box.left) / box.width) * W - LEFT) / (W - LEFT - 6);
          setAt(min + Math.min(1, Math.max(0, share)) * (max - min));
        }}
        onPointerLeave={() => setAt(null)}
      >
        <clipPath id={`clip-${block.title.length}-${min}-${max}`}>
          <rect x={LEFT} y={4} width={W - LEFT - 6} height={H - BOTTOM - 4} />
        </clipPath>
        {ticks(low, high).map((value) => (
          <g key={value}>
            <line className={value === 0 ? "axis" : "grid"} x1={LEFT} x2={W - 6} y1={y(value)} y2={y(value)} />
            <text x={LEFT - 6} y={y(value) + 4} textAnchor="end">{short(value)}</text>
          </g>
        ))}
        {ticks(min, max).map((value) => (
          <text key={value} x={x(value)} y={H - 6} textAnchor={x(value) > W - 20 ? "end" : "middle"}>{short(value)}</text>
        ))}
        <g clipPath={`url(#clip-${block.title.length}-${min}-${max})`}>
          {lines.map((points, index) => (
            <path key={index} data-paint={index} d={path(points)} />
          ))}
        </g>
        {at !== null ? <line className="now" x1={x(at)} x2={x(at)} y1={4} y2={H - BOTTOM} /> : null}
        {at !== null ? work.map((each, index) => {
          const value = each({ ...values, x: at });
          return value >= low && value <= high ? <circle key={index} data-paint={index} cx={x(at)} cy={y(value)} r={4} /> : null;
        }) : null}
      </svg>
      <figcaption>
        <span className="soft small">
          At {short(where)} {block.x.label}
        </span>
        {block.lines.map((line, index) => (
          <span key={index} data-paint={index}>
            <i aria-hidden="true" /> {line.label} <b>{short(work[index]({ ...values, x: where }))}</b>
          </span>
        ))}
      </figcaption>
    </figure>
  );
}
