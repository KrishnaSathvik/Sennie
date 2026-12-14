"use client";

import { useEffect, useState } from "react";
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

/** Who to reach, for this danger in this country. It needs no server, no voice and no connection. */
export function Help({ danger, country }: { danger: Danger; country: string | null }) {
  const { emergency, line, other, known } = helpFor(danger, country);
  return (
    <div className="help" role="region" aria-label="Help">
      <b>{danger === "medical" ? "Get medical help now" : "Talk to a person now"}</b>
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

/** One line for when Lilt cannot answer. It is always there, because then nobody can tell whether it is needed. */
export function HelpLine() {
  const [country, setCountry] = useState<string | null>(null);
  useEffect(() => setCountry(countryOf(Intl.DateTimeFormat().resolvedOptions().timeZone)), []);
  const { emergency, line } = helpFor("self", country);
  return (
    <small className="help-line">
      In danger?{" "}
      {emergency && line?.call ? (
        <>
          Call <a href={`tel:${emergency}`}>{emergency}</a>. To talk, <a href={`tel:${dial(line.call)}`}>{line.call}</a>.
        </>
      ) : (
        <>
          Call your emergency number, or{" "}
          <a href={ELSEWHERE} target="_blank" rel="noreferrer">
            find a line
          </a>
          .
        </>
      )}
    </small>
  );
}
