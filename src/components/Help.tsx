"use client";

import { useState } from "react";
import { createPortal } from "react-dom";
import { Sheet } from "@/components/Sheet";
import { countryOf, ELSEWHERE, helpFor, type Danger, type Line } from "@/lib/help";

const dial = (number: string) => number.replace(/[^\d+]/g, "");

const Reach = ({ line }: { line: Line }) => (
  <>
    {line.call ? (
      <a className="btn quiet" href={`tel:${dial(line.call)}`}>
        Call {line.call}
      </a>
    ) : null}
    {line.text ? (
      <a className="btn quiet" href={`sms:${dial(line.text)}${line.say ? `?&body=${line.say}` : ""}`}>
        Text {line.say ? `${line.say} to ` : ""}
        {line.text}
      </a>
    ) : null}
  </>
);

/** Who to reach, for this danger in this country. Null when they asked for it themselves. It needs no server, no voice and no connection. */
export function Help({ danger, country }: { danger: Danger | null; country: string | null }) {
  const { emergency, line, other, known } = helpFor(danger, country);
  return (
    <div className="help" role="region" aria-label="Help">
      {danger ? <b>{danger === "medical" ? "Get medical help now" : "Talk to a person now"}</b> : null}
      <div>
        {danger !== "medical" && line ? <Reach line={line} /> : null}
        {emergency ? (
          <a className="btn" href={`tel:${emergency}`}>
            Emergency {emergency}
          </a>
        ) : null}
        {!known && danger !== "medical" ? (
          <a className="btn" href={ELSEWHERE} target="_blank" rel="noreferrer">
            Find a line near you
          </a>
        ) : null}
      </div>
      <small>
        {line ? (
          <>
            {line.name}.{" "}
            {line.link ? (
              <>
                <a href={line.link} target="_blank" rel="noreferrer">
                  {line.call ? "Other lines" : "Find the number"}
                </a>
                .{" "}
              </>
            ) : null}
          </>
        ) : null}
        {other?.call ? (
          <>
            {other.name}: <a href={`tel:${dial(other.call)}`}>{other.call}</a>.{" "}
          </>
        ) : null}
        {known ? null : "In danger now? Call your local emergency number. "}
        {danger === "abuse" ? "If someone checks your phone, you can delete this talk under More. " : null}
        {known ? (
          <>
            Somewhere else?{" "}
            <a href={ELSEWHERE} target="_blank" rel="noreferrer">
              Find a line
            </a>
          </>
        ) : null}
      </small>
    </div>
  );
}

/** A quiet way to the numbers for when Lilt cannot answer, so cannot tell either. They show only when asked for, and need no server. */
export function HelpLink({ className }: { className?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className={className} type="button" onClick={() => setOpen(true)}>
        Need urgent help?
      </button>
      {open
        ? createPortal(
            <Sheet title="Reach a person" onClose={() => setOpen(false)}>
              <Help danger={null} country={countryOf(Intl.DateTimeFormat().resolvedOptions().timeZone)} />
              <button className="btn quiet" type="button" onClick={() => setOpen(false)}>
                Close
              </button>
            </Sheet>,
            document.body, // The link can sit in a status line, which would read the whole sheet out.
          )
        : null}
    </>
  );
}
