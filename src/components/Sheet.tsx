"use client";

import { useId, useLayoutEffect, useRef } from "react";
import { CloseIcon } from "@/components/icons";

const ROOMY = 600; // From here up there is room beside the thing that opened it.

/**
 * Every dialog: from the bottom edge on a phone, in the middle on anything wider, or beside the button it came from when given one.
 * The browser keeps focus inside, closes it on Escape and puts focus back after.
 */
export function Sheet({ title, from, foot, onClose, children }: { title: string; from?: HTMLElement | null; /** Stays in sight while the rest scrolls. */ foot?: React.ReactNode; onClose: () => void; children: React.ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const pressed = useRef<EventTarget | null>(null);
  const id = useId();

  // Before the dialog leaves the page, because only then does the browser give focus back.
  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    // The title first, so it is read out, and so no keyboard covers the dialog before it has been seen.
    heading.current!.focus({ preventScroll: true });
    return () => element.close();
  }, []);

  useLayoutEffect(() => {
    if (!from) return;
    const place = () => {
      const element = dialog.current!;
      if (innerWidth < ROOMY || !from.isConnected) return element.removeAttribute("style");
      const near = from.getBoundingClientRect();
      const { offsetWidth: w, offsetHeight: h } = element;
      const under = near.bottom + 8;
      element.style.left = `${Math.max(16, Math.min(innerWidth - w - 16, near.left))}px`;
      element.style.top = `${Math.max(16, under + h + 16 <= innerHeight ? under : near.top - h - 8)}px`;
    };
    place();
    const opened = new ResizeObserver(place);
    opened.observe(dialog.current!);
    window.addEventListener("resize", place);
    return () => {
      opened.disconnect();
      window.removeEventListener("resize", place);
    };
  }, [from]);

  return (
    <dialog
      className={from ? "sheet menu" : "sheet"}
      ref={dialog}
      aria-labelledby={id}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onPointerDown={(event) => (pressed.current = event.target)}
      // Only a press that began outside closes it, not one that slipped out while choosing words.
      onClick={(event) => event.target === dialog.current && pressed.current === dialog.current && onClose()}
    >
      <div className="sheet-top">
        <h2 id={id} ref={heading} tabIndex={-1}>
          {title}
        </h2>
        <button type="button" aria-label="Close" onClick={onClose}>
          <CloseIcon />
        </button>
      </div>
      {/* With only words in it, the keyboard needs a way in to scroll. */}
      <div className="sheet-in" {...(foot ? { tabIndex: 0, role: "group", "aria-labelledby": id } : {})}>
        {children}
      </div>
      {foot ? <div className="sheet-foot">{foot}</div> : null}
    </dialog>
  );
}

export function Confirm({ title, text, yes, no, also, busy, problem, onYes, onClose }: { title: string; text: string; yes: string; no: string; /** A second way to say yes. */ also?: { name: string; act: () => void }; busy: boolean; problem: string; onYes: () => void; onClose: () => void }) {
  return (
    <Sheet title={title} onClose={onClose}>
      <p>{text}</p>
      {problem ? <p className="problem" role="alert">{problem}</p> : null}
      <div className="answers">
        <button className="btn" type="button" disabled={busy} onClick={onYes}>
          {yes}
        </button>
        {also ? (
          <button className="btn quiet" type="button" disabled={busy} onClick={also.act}>
            {also.name}
          </button>
        ) : null}
        <button className="btn quiet" type="button" onClick={onClose}>
          {no}
        </button>
      </div>
    </Sheet>
  );
}

export function Switch({ name, note, on, disabled, onChange }: { name: string; note?: string; on: boolean; disabled?: boolean; onChange: (on: boolean) => void }) {
  return (
    <button className="switch" type="button" role="switch" aria-checked={on} disabled={disabled} onClick={() => onChange(!on)}>
      <span>
        <b>{name}</b>
        {note ? <small>{note}</small> : null}
      </span>
      <i />
    </button>
  );
}
