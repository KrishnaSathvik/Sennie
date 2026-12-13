"use client";

import { useState } from "react";
import type { Creation, Flashcards, Quiz, Recipe } from "@/lib/blocks";
import { useKept } from "@/lib/client/use-made";

const toggled = (list: number[], index: number) => (list.includes(index) ? list.filter((each) => each !== index) : [...list, index]);

/** One question at a time. The answer and the reason show once they have chosen. */
export function QuizView({ item, block }: { item: Creation; block: Quiz }) {
  const [state, keep] = useKept(item);
  const answers = block.questions.map((_, index) => state.answers?.[index] ?? null);
  const firstOpen = answers.indexOf(null);
  const [at, setAt] = useState(firstOpen === -1 ? block.questions.length : firstOpen);
  const right = block.questions.filter((each, index) => answers[index] === each.answer).length;

  if (at >= block.questions.length) {
    const missed = block.questions.flatMap((each, index) => (answers[index] === each.answer ? [] : [{ ...each, index }]));
    return (
      <div className="quiz">
        <p className="result">
          {right} of {block.questions.length} right
        </p>
        {missed.length > 0 ? (
          <ul className="missed">
            {missed.map((each) => (
              <li key={each.index}>
                {each.question} <b>{each.choices[each.answer]}</b>
              </li>
            ))}
          </ul>
        ) : null}
        <button
          className="btn quiet"
          type="button"
          onClick={() => {
            keep({ answers: [] });
            setAt(0);
          }}
        >
          Start over
        </button>
      </div>
    );
  }
  const { question, choices, answer, why } = block.questions[at];
  const given = answers[at];
  return (
    <div className="quiz">
      <p className="soft small">
        {at + 1} of {block.questions.length}
      </p>
      <p className="question">{question}</p>
      <div className="choices">
        {choices.map((choice, index) => (
          <button
            key={index}
            type="button"
            disabled={given !== null}
            data-mark={given === null ? undefined : index === answer ? "right" : index === given ? "wrong" : undefined}
            onClick={() => {
              const next = answers.map((each, place) => (place === at ? index : each));
              keep({ answers: next }, !next.includes(null));
            }}
          >
            <span>{choice}</span>
            {given === null ? null : index === answer ? <em>Right</em> : index === given ? <em>Your answer</em> : null}
          </button>
        ))}
      </div>
      {given !== null ? (
        <div role="status">
          {why ? <p>{why}</p> : null}
          <button className="btn" type="button" onClick={() => setAt(at + 1)}>
            {at + 1 === block.questions.length ? "See how you did" : "Next"}
          </button>
        </div>
      ) : null}
    </div>
  );
}

/** Cards they do not know yet come round again until none are left. */
export function Cards({ item, block }: { item: Creation; block: Flashcards }) {
  const [state, keep] = useKept(item);
  const known = state.known ?? [];
  const left = block.cards.map((_, index) => index).filter((index) => !known.includes(index));
  const [now, setNow] = useState(left[0] ?? 0);
  const [turned, setTurned] = useState(false);
  const voices = typeof window !== "undefined" && "speechSynthesis" in window;

  if (left.length === 0) {
    return (
      <div className="quiz">
        <p className="result">You know all {block.cards.length}</p>
        <button
          className="btn quiet"
          type="button"
          onClick={() => {
            keep({ known: [] });
            setNow(0);
            setTurned(false);
          }}
        >
          Go through them again
        </button>
      </div>
    );
  }
  const card = left.includes(now) ? now : left[0];
  const { front, back } = block.cards[card];
  function next(knows: boolean) {
    const rest = left.filter((index) => index !== card);
    // The next one after this, going round to the start.
    setNow(rest.find((index) => index > card) ?? rest[0] ?? card);
    setTurned(false);
    keep(knows ? { known: [...known, card] } : {}, knows && rest.length === 0);
  }
  return (
    <div className="quiz">
      <p className="soft small">
        {known.length} of {block.cards.length} known
      </p>
      <button className="flash" type="button" aria-live="polite" onClick={() => setTurned(!turned)}>
        <span>{turned ? back : front}</span>
        <small>{turned ? "Tap to turn back" : "Tap to turn over"}</small>
      </button>
      <div className="acts">
        {turned ? (
          <>
            <button className="btn" type="button" onClick={() => next(true)}>
              I know it
            </button>
            <button className="btn quiet" type="button" onClick={() => next(false)}>
              Show it again later
            </button>
          </>
        ) : null}
        {block.language && voices ? (
          <button
            className="link"
            type="button"
            onClick={() => {
              const words = new SpeechSynthesisUtterance(front);
              words.lang = block.language!;
              speechSynthesis.cancel();
              speechSynthesis.speak(words);
            }}
          >
            Hear it
          </button>
        ) : null}
      </div>
    </div>
  );
}

export function Checks({ item, list, numbered }: { item: Creation; list: string[]; numbered?: boolean }) {
  const [state, keep] = useKept(item);
  const done = state.done ?? [];
  return (
    <ul className="checks">
      {list.map((text, index) => (
        <li key={index}>
          <label>
            <input
              type="checkbox"
              checked={done.includes(index)}
              onChange={() => {
                const next = toggled(done, index);
                keep({ done: next }, next.length === list.length);
              }}
            />
            <span>
              {numbered ? <b>{index + 1}. </b> : null}
              {text}
            </span>
          </label>
        </li>
      ))}
    </ul>
  );
}

const PARTS: [number, string][] = [[0, ""], [1 / 8, "⅛"], [1 / 4, "¼"], [1 / 3, "⅓"], [1 / 2, "½"], [2 / 3, "⅔"], [3 / 4, "¾"], [1, ""]];

/** Kitchen amounts: 1½ rather than 1.5, and 340 rather than 338.7. */
export function amountText(value: number, unit: string): string {
  if (/^(g|ml|grams?|millilit(er|re)s?)$/i.test(unit) || value >= 20) return String(value >= 50 ? Math.round(value / 5) * 5 : Math.round(value));
  const whole = Math.floor(value);
  const [near, sign] = PARTS.reduce((best, part) => (Math.abs(part[0] - (value - whole)) < Math.abs(best[0] - (value - whole)) ? part : best));
  const total = near === 1 ? whole + 1 : whole;
  return total === 0 && !sign ? value.toFixed(2) : `${total || ""}${sign}`;
}

export function RecipeView({ item, block }: { item: Creation; block: Recipe }) {
  const [state, keep] = useKept(item);
  const serves = state.serves ?? block.serves;
  return (
    <>
      <div className="serves" role="group" aria-label="How many it serves">
        <button type="button" aria-label="One less" disabled={serves <= 1} onClick={() => keep({ serves: serves - 1 })}>
          −
        </button>
        <p role="status">
          Serves <b>{serves}</b>
        </p>
        <button type="button" aria-label="One more" disabled={serves >= 50} onClick={() => keep({ serves: serves + 1 })}>
          +
        </button>
      </div>
      <ul className="amounts">
        {block.ingredients.map((each, index) => (
          <li key={index}>
            <b>{each.amount === null ? "" : `${amountText((each.amount * serves) / block.serves, each.unit)} ${each.unit}`.trim()}</b>
            <span>{each.name}</span>
          </li>
        ))}
      </ul>
      <Checks item={item} list={block.steps} numbered />
    </>
  );
}
