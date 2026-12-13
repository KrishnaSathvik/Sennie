"use client";

import { useEffect, useRef } from "react";

/** A dialog from the bottom edge. The browser keeps focus inside, closes it on Escape and puts focus back after. */
export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  return (
    <dialog
      className="sheet"
      ref={dialog}
      aria-labelledby="sheet-title"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => event.target === dialog.current && onClose()}
    >
      <h2 id="sheet-title">{title}</h2>
      {children}
    </dialog>
  );
}

export function Confirm({ title, text, yes, no, busy, problem, onYes, onClose }: { title: string; text: string; yes: string; no: string; busy: boolean; problem: string; onYes: () => void; onClose: () => void }) {
  return (
    <Sheet title={title} onClose={onClose}>
      <p>{text}</p>
      {problem ? <p className="problem" role="alert">{problem}</p> : null}
      <button className="btn" type="button" disabled={busy} onClick={onYes}>
        {yes}
      </button>
      <button className="btn quiet" type="button" onClick={onClose}>
        {no}
      </button>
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
