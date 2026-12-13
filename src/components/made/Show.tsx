"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { PlayIcon } from "@/components/icons";
import { short, ticks } from "@/components/made/Graph";
import type { Chart, Creation, Diagram, File as MadeFile, Frets, Marks, Picture, Table, Timeline } from "@/lib/blocks";
import { fileName, saveFile, strike } from "@/lib/client/band";
import { usePlayer } from "@/lib/client/player";
import { read } from "@/lib/client/session";
import { STRINGS } from "@/lib/score";

// Rows and numbers ---------------------------------------------------------------

const cell = (value: string) => {
  // A leading = or + would be run as a formula by a spreadsheet.
  const safe = /^[=+@\t\r]|^-(?![\d.])/.test(value) ? `'${value}` : value;
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};
const csv = (rows: string[][]) => new Blob([`﻿${rows.map((row) => row.map(cell).join(",")).join("\r\n")}`], { type: "text/csv" });

const SaveRows = ({ title, rows }: { title: string; rows: string[][] }) => (
  <div className="under">
    <button type="button" onClick={() => saveFile(csv(rows), fileName(title, "csv"))}>
      Download as a spreadsheet
    </button>
  </div>
);

const Grid = ({ columns, rows }: { columns: string[]; rows: string[][] }) => (
  <div className="grid-scroll" tabIndex={0} role="region" aria-label="Table">
    <table>
      <thead>
        <tr>
          {columns.map((name, index) => (
            <th key={index} scope="col">{name}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row, index) => (
          <tr key={index}>
            {row.map((value, at) => (at === 0 ? <th key={at} scope="row">{value}</th> : <td key={at}>{value}</td>))}
          </tr>
        ))}
      </tbody>
    </table>
  </div>
);

export const TableView = ({ block }: { block: Table }) => (
  <>
    <Grid columns={block.columns} rows={block.rows} />
    <SaveRows title={block.title} rows={[block.columns, ...block.rows]} />
  </>
);

const W = 320;
const H = 180;
const LEFT = 42;
const BOTTOM = 24;

export function ChartView({ block }: { block: Chart }) {
  const { points, kind, unit } = block;
  const [at, setAt] = useState<number | null>(null);
  const [rows, setRows] = useState(false);
  const top = Math.max(...points.map((point) => point.value));
  const least = Math.min(...points.map((point) => point.value));
  // Bars always start at zero. A line may start higher, or small changes would not show.
  const low = kind === "bars" || least >= 0 && least < top * 0.5 ? Math.min(0, least) : least - (top - least || 1) * 0.15;
  const high = Math.max(kind === "bars" ? 0 : -Infinity, top + (top - low || 1) * 0.08);
  const step = (W - LEFT - 6) / points.length;
  const x = (index: number) => LEFT + step * (index + 0.5);
  const y = (value: number) => H - BOTTOM - ((value - low) / (high - low)) * (H - BOTTOM - 8);
  const every = Math.ceil(points.length / 7);
  const shown = at ?? points.length - 1;
  const named = (value: number) => `${short(value)}${unit ? ` ${unit}` : ""}`;
  return (
    <figure className="plot">
      <p className="reading" role="status">
        <b>{named(points[shown].value)}</b> <span className="soft">{points[shown].label}</span>
      </p>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${block.title}. ${points.map((point) => `${point.label}: ${named(point.value)}`).join(", ")}`}>
        {ticks(low, high).map((value) => (
          <g key={value}>
            <line className={value === 0 ? "axis" : "grid"} x1={LEFT} x2={W - 6} y1={y(value)} y2={y(value)} />
            <text x={LEFT - 6} y={y(value) + 4} textAnchor="end">{short(value)}</text>
          </g>
        ))}
        {kind === "line" ? <path data-paint={0} d={points.map((point, index) => `${index ? "L" : "M"}${x(index)} ${y(point.value)}`).join("")} /> : null}
        {points.map((point, index) => (
          <g key={index} data-dim={at !== null && at !== index ? true : undefined}>
            {kind === "bars" ? (
              <rect data-paint={0} x={x(index) - Math.min(14, step * 0.36)} width={Math.min(28, step * 0.72)} y={Math.min(y(0), y(point.value))} height={Math.max(1, Math.abs(y(0) - y(point.value)))} rx={Math.min(3, step * 0.15)} />
            ) : (
              <circle data-paint={0} cx={x(index)} cy={y(point.value)} r={index === shown ? 5 : 3.5} />
            )}
            {index % every === 0 ? (
              <text x={x(index)} y={H - 6} textAnchor="middle">{point.label.length > 8 ? `${point.label.slice(0, 7)}…` : point.label}</text>
            ) : null}
            <rect className="touch" x={x(index) - step / 2} width={step} y={0} height={H} onPointerEnter={() => setAt(index)} onPointerDown={() => setAt(index)} />
          </g>
        ))}
      </svg>
      {rows ? <Grid columns={["", unit || "Value"]} rows={points.map((point) => [point.label, short(point.value)])} /> : null}
      <div className="under">
        <button type="button" aria-expanded={rows} onClick={() => setRows(!rows)}>
          {rows ? "Hide the numbers" : "Show the numbers"}
        </button>
        <button type="button" onClick={() => saveFile(csv([["", unit || "Value"], ...points.map((point) => [point.label, String(point.value)])]), fileName(block.title, "csv"))}>
          Download as a spreadsheet
        </button>
      </div>
    </figure>
  );
}

export const TimelineView = ({ block }: { block: Timeline }) => (
  <ol className="timeline">
    {block.items.map((item, index) => (
      <li key={index}>
        <span>{item.when}</span>
        <b>{item.title}</b>
        {item.detail ? <p>{item.detail}</p> : null}
      </li>
    ))}
  </ol>
);

// Boxes and arrows ------------------------------------------------------------------

const BOX = { w: 130, across: 16, down: 52 };
const LANE = 14;
/** Long words need a taller box, and then all of them are. */
const tallOf = ({ boxes }: Diagram) => (boxes.some((box) => box.text.length > 40) ? 104 : 76);

/** Rows from top to bottom: each box sits below everything that leads to it, as far as loops allow. */
export function layout(diagram: Diagram): { width: number; height: number; place: Map<string, { x: number; y: number }>; through: { x: number; y: number }[][] } {
  const { boxes, arrows } = diagram;
  const tall = tallOf(diagram);
  const depth = new Map(boxes.map((box) => [box.id, 0]));
  const into = (id: string) => arrows.filter((arrow) => arrow.to === id).length;
  const order: string[] = [];
  const walk = (id: string, path: Set<string>) => {
    if (path.has(id)) return; // A loop. Its last arrow points back up.
    if (!order.includes(id)) order.push(id);
    for (const arrow of arrows) {
      if (arrow.from !== id || path.has(arrow.to)) continue;
      if (depth.get(arrow.to)! >= depth.get(id)! + 1) continue;
      depth.set(arrow.to, depth.get(id)! + 1);
      walk(arrow.to, new Set([...path, id]));
    }
  };
  boxes.filter((box) => into(box.id) === 0).forEach((box) => walk(box.id, new Set()));
  boxes.forEach((box) => order.includes(box.id) || walk(box.id, new Set()));
  const at = (id: string) => depth.get(id)!;
  // An arrow that passes a row gets its own narrow place in it, so it never runs behind a box.
  type Spot = { key: string; wide: number; from: string[] };
  const rows: Spot[][] = Array.from({ length: Math.max(...depth.values()) + 1 }, () => []);
  for (const { id } of boxes) rows[at(id)].push({ key: id, wide: BOX.w, from: arrows.flatMap((arrow, index) => (arrow.to !== id || at(arrow.from) >= at(id) ? [] : [at(id) - at(arrow.from) > 1 ? `${index}:${at(id) - 1}` : arrow.from])) });
  arrows.forEach((arrow, index) => {
    for (let row = at(arrow.from) + 1; row < at(arrow.to); row++) rows[row].push({ key: `${index}:${row}`, wide: LANE, from: [row === at(arrow.from) + 1 ? arrow.from : `${index}:${row - 1}`] });
  });
  const wideOf = (row: Spot[]) => row.reduce((sum, spot) => sum + spot.wide, 0) + (row.length - 1) * BOX.across;
  const width = Math.max(...rows.map(wideOf));
  const middle = new Map<string, number>();
  const place = new Map<string, { x: number; y: number }>();
  rows.forEach((row, down) => {
    // Below what leads to it, so fewer arrows cross.
    const pull = (spot: Spot) => (spot.from.length ? spot.from.reduce((sum, key) => sum + (middle.get(key) ?? width / 2), 0) / spot.from.length : width / 2);
    if (down > 0) row.sort((a, b) => pull(a) - pull(b));
    let x = (width - wideOf(row)) / 2;
    for (const { key, wide } of row) {
      middle.set(key, x + wide / 2);
      place.set(key, { x, y: down * (tall + BOX.down) });
      x += wide + BOX.across;
    }
  });
  const through = arrows.map((arrow, index) => Array.from({ length: Math.max(0, at(arrow.to) - at(arrow.from) - 1) }, (_, step) => ({ x: middle.get(`${index}:${at(arrow.from) + 1 + step}`)!, y: (at(arrow.from) + 1 + step) * (tall + BOX.down) })));
  return { width, height: rows.length * tall + (rows.length - 1) * BOX.down, place, through };
}

export function DiagramView({ block }: { block: Diagram }) {
  const { width, height, place, through } = useMemo(() => layout(block), [block]);
  const tall = tallOf(block);
  const names = new Map(block.boxes.map((box) => [box.id, box.text]));
  const tip = `tip-${block.boxes.length}-${block.arrows.length}`;
  return (
    <div className="grid-scroll" tabIndex={0} role="region" aria-label="Diagram">
      <div className="diagram" style={{ width, height }}>
        <svg viewBox={`0 0 ${width} ${height}`} width={width} height={height} aria-hidden="true">
          <marker id={tip} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M0 0 8 4 0 8Z" />
          </marker>
          {block.arrows.map((arrow, index) => {
            const [from, to] = [place.get(arrow.from)!, place.get(arrow.to)!];
            const level = from.y === to.y;
            const down = to.y > from.y;
            const right = to.x > from.x;
            const a = level ? { x: from.x + (right ? BOX.w : 0), y: from.y + tall / 2 } : { x: from.x + BOX.w / 2, y: from.y + (down ? tall : 0) };
            const b = level ? { x: to.x + (right ? 0 : BOX.w), y: to.y + tall / 2 } : { x: to.x + BOX.w / 2, y: to.y + (down ? 0 : tall) };
            const curve = (one: { x: number; y: number }, two: { x: number; y: number }) => {
              const bend = level ? 0 : (two.y - one.y) / 2;
              return `C${one.x} ${one.y + bend} ${two.x} ${two.y - bend} ${two.x} ${two.y}`;
            };
            let last = a;
            let line = `M${a.x} ${a.y}`;
            for (const spot of through[index]) {
              line += `${curve(last, spot)}V${spot.y + tall}`;
              last = { x: spot.x, y: spot.y + tall };
            }
            return <path key={index} d={line + curve(last, b)} markerEnd={`url(#${tip})`} />;
          })}
        </svg>
        {block.boxes.map((box) => (
          <p key={box.id} style={{ left: place.get(box.id)!.x, top: place.get(box.id)!.y, width: BOX.w, height: tall }}>
            <span>{box.text}</span>
          </p>
        ))}
        {block.arrows.map((arrow, index) => {
          if (!arrow.text) return null;
          const [from, to] = [place.get(arrow.from)!, place.get(arrow.to)!];
          const first = through[index][0];
          const spot = first ? { left: (from.x + BOX.w / 2 + first.x) / 2, top: from.y + tall + BOX.down / 2 } : { left: (from.x + to.x + BOX.w) / 2, top: (from.y + to.y + tall) / 2 };
          return (
            <small key={index} style={spot}>
              {arrow.text}
            </small>
          );
        })}
      </div>
      <ul className="sr">
        {block.arrows.map((arrow, index) => (
          <li key={index}>
            {names.get(arrow.from)} leads to {names.get(arrow.to)}
            {arrow.text ? `: ${arrow.text}` : ""}
          </li>
        ))}
      </ul>
    </div>
  );
}

// Strings -----------------------------------------------------------------------------

export const FretsView = ({ block }: { block: Frets }) => (
  <ul className="shapes">
    {block.shapes.map((shape, index) => (
      <li key={index}>
        <Shape strings={shape.strings} name={shape.name} />
        <button
          type="button"
          aria-label={`Hear ${shape.name}`}
          onClick={() => void strike("guitar", shape.strings.flatMap((fret, string) => (fret === null ? [] : [STRINGS[block.instrument][string] + fret])), 0.04, 2.5)}
        >
          <PlayIcon /> {shape.name}
        </button>
      </li>
    ))}
  </ul>
);

function Shape({ strings, name }: { strings: (number | null)[]; name: string }) {
  const held = strings.filter((fret): fret is number => Boolean(fret));
  // Up the neck, start at the lowest fret held instead of the nut.
  const first = held.length === 0 || Math.max(...held) <= 4 ? 1 : Math.min(...held);
  const gap = 14;
  const x = (string: number) => 18 + string * gap;
  const right = x(strings.length - 1);
  const words = strings.map((fret, index) => `string ${strings.length - index} ${fret === null ? "not played" : fret === 0 ? "open" : `fret ${fret}`}`).join(", ");
  return (
    <svg viewBox={`0 0 ${right + 18} 106`} role="img" aria-label={`${name}: ${words}`}>
      {first > 1 ? <text x={2} y={32}>{first}</text> : <line className="nut" x1={x(0)} x2={right} y1={18} y2={18} />}
      {[0, 1, 2, 3, 4, 5].map((fret) => (
        <line key={fret} x1={x(0)} x2={right} y1={18 + fret * 16} y2={18 + fret * 16} />
      ))}
      {strings.map((fret, string) => (
        <g key={string}>
          <line x1={x(string)} x2={x(string)} y1={18} y2={98} />
          {fret ? <circle cx={x(string)} cy={18 + (fret - first + 0.5) * 16} r={5.5} /> : <text x={x(string)} y={12} textAnchor="middle">{fret === null ? "×" : "○"}</text>}
        </g>
      ))}
    </svg>
  );
}

// Pictures and files --------------------------------------------------------------------

export function MarksView({ block }: { block: Marks }) {
  const { link } = usePlayer();
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [on, setOn] = useState<number | null>(null);
  // Without the photo there is nothing for the dots to sit on.
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    let active = true;
    link(block.media).then((found) => active && setUrl(found), () => active && setFailed(true));
    return () => {
      active = false;
    };
  }, [block.media, link]);
  return (
    <>
      <div className="marked">
        {failed ? <p className="small soft">The photo did not load.</p> : null}
        {url && !failed ? <img src={url} alt={`Your photo, with ${block.points.length} places marked`} onLoad={() => setSeen(true)} onError={() => setFailed(true)} /> : null}
        {seen && !failed
          ? block.points.map((point, index) => (
              <button key={index} type="button" aria-pressed={on === index} aria-label={`${index + 1}: ${point.text}`} style={{ left: `${point.x * 100}%`, top: `${point.y * 100}%` }} onClick={() => setOn(on === index ? null : index)}>
                <i>{index + 1}</i>
              </button>
            ))
          : null}
      </div>
      <ol className="labels">
        {block.points.map((point, index) => (
          <li key={index} data-on={on === index || undefined}>
            <i aria-hidden="true">{index + 1}</i>
            <span>{point.text}</span>
          </li>
        ))}
      </ol>
    </>
  );
}

type Links = { url: string; save: string };
/** Private talks carry the file itself. Everything else asks for a link, which works for five minutes. */
const linksFor = async (item: Creation): Promise<Links> => {
  if (item.data) return { url: item.data, save: item.data };
  const links = await read<Links>(`creations/${item.id}/file`);
  if (!links) throw new Error("no file");
  return links;
};

export function PictureView({ item, block }: { item: Creation; block: Picture }) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const { id, data } = item;
  useEffect(() => {
    let active = true;
    linksFor({ id, data } as Creation).then((found) => active && setUrl(found.url), () => active && setFailed(true));
    return () => {
      active = false;
    };
  }, [id, data]);
  return (
    <>
      <div className="drawn">{failed ? <p className="small soft">The picture did not load.</p> : url ? <img src={url} alt={block.describe} onError={() => setFailed(true)} /> : null}</div>
      <SaveFile item={item} name={fileName(block.title, "png")} quiet />
    </>
  );
}

const KINDS: Record<string, string> = { pdf: "PDF", docx: "Word document", xlsx: "Spreadsheet", csv: "Spreadsheet", ics: "Calendar", txt: "Text", md: "Text", png: "Picture", mid: "Notes", wav: "Sound" };

export function FileView({ item, block }: { item: Creation; block: MadeFile }) {
  const kind = KINDS[block.name.split(".")[1]];
  const size = block.bytes ? (block.bytes < 1_000_000 ? `${Math.max(1, Math.round(block.bytes / 1000))} KB` : `${(block.bytes / 1_000_000).toFixed(1)} MB`) : null;
  return (
    <>
      <p className="soft">
        {block.name}
        <br />
        {[kind, size].filter(Boolean).join(", ")}
      </p>
      <SaveFile item={item} name={block.name} />
    </>
  );
}

function SaveFile({ item, name, quiet }: { item: Creation; name: string; quiet?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const link = useRef<HTMLAnchorElement>(null);
  async function save() {
    setBusy(true);
    setFailed(false);
    try {
      const { save: url } = await linksFor(item);
      link.current!.href = url;
      link.current!.click();
    } catch (error) {
      console.error("file", error);
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="acts" style={{ marginTop: 0 }}>
      <button className={quiet ? "link" : "btn"} type="button" disabled={busy} onClick={() => void save()}>
        Download
      </button>
      <a ref={link} download={name} hidden />
      {failed ? <p className="problem small" role="alert">That did not work. Try again.</p> : null}
    </div>
  );
}
