"use client";

import { useEffect, useState } from "react";
import { SignIn } from "@/components/SignIn";
import { announceChange, api, auth, CHANGED, read } from "@/lib/client/session";
import type { VoiceId } from "@/lib/types";

const voices: { id: VoiceId; name: string; note: string }[] = [
  { id: "calm", name: "Calm", note: "Slower, and softer when you are." },
  { id: "playful", name: "Playful", note: "A little brighter, still close." },
  { id: "neutral", name: "Neutral", note: "Even, and easy to listen to." },
];

type Account = { email: string | null };

export function SettingsApp() {
  // undefined while loading, null when nobody has talked on this phone yet.
  const [account, setAccount] = useState<Account | null | undefined>(undefined);
  const [voice, setVoice] = useState<VoiceId>("calm");
  const [sheet, setSheet] = useState<"delete" | "sign-in" | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");

  useEffect(() => {
    let active = true;
    async function load() {
      const { data } = await auth().getSession();
      const me = await read<{ voice: VoiceId }>("me").catch(() => null);
      if (!active) return;
      const user = data.session?.user;
      setAccount(user ? { email: user.is_anonymous ? null : (user.email ?? null) } : null);
      if (me) setVoice(me.voice);
    }
    void load();
    window.addEventListener(CHANGED, load);
    return () => {
      active = false;
      window.removeEventListener(CHANGED, load);
    };
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && setSheet(null);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  async function choose(next: VoiceId) {
    const before = voice;
    setVoice(next);
    setNote("");
    const saved = await api("me", { method: "PATCH", body: JSON.stringify({ voice: next }) }).catch(() => null);
    if (!saved?.ok) {
      setVoice(before);
      setNote("That did not save. Try again.");
    }
  }

  async function leave(message: string) {
    await auth().signOut({ scope: "local" });
    setSheet(null);
    setVoice("calm");
    setNote(message);
    announceChange();
  }

  async function removeEverything() {
    setBusy(true);
    const response = await api("me", { method: "DELETE" }).catch(() => null);
    setBusy(false);
    if (response?.ok) return leave("Everything is gone: your talks, your patterns, and your clips.");
    setSheet(null);
    setNote("That did not finish, so some of your data may still be here. Try again.");
  }

  return (
    <main className="column patterns">
      <div className="page-head">
        <p className="eyebrow">Account</p>
      </div>
      <h1>Settings</h1>
      <p className="lede">How Lilt sounds, and what it keeps.</p>
      {note ? (
        <p className="sample-banner settings-note" role="status">
          {note}
        </p>
      ) : null}

      <section>
        <h2>Voice</h2>
        <ul className="choices">
          {voices.map((item) => (
            <li key={item.id}>
              <button type="button" aria-pressed={voice === item.id} disabled={!account} onClick={() => void choose(item.id)}>
                <span>{item.name}</span>
                <span className="note">{item.note}</span>
              </button>
            </li>
          ))}
        </ul>
        {account === null ? <p className="section-end section-note">You can choose a voice after your first talk.</p> : null}
      </section>

      <section className="settings-actions">
        {account?.email ? null : (
          <button className="row-button" type="button" disabled={account === undefined} onClick={() => setSheet("sign-in")}>
            {account ? "Save your conversations" : "Sign in"}
          </button>
        )}
        {account ? (
          <button className="row-button danger" type="button" onClick={() => setSheet("delete")}>
            Delete my data
          </button>
        ) : null}
        {account?.email ? (
          <button className="row-button" type="button" onClick={() => void leave("You’re signed out on this phone.")}>
            Sign out
          </button>
        ) : null}
        {account ? (
          <p className="section-note">
            {account.email ? `Signed in as ${account.email}.` : "Your talks are only reachable from this browser until you save them with an email."}
          </p>
        ) : null}
      </section>

      {sheet ? (
        <div className="sheet-layer sheet-fixed">
          <button className="sheet-backdrop" type="button" aria-label="Close" onClick={() => setSheet(null)} />
          {sheet === "delete" ? (
            <section className="sheet sheet-short" role="dialog" aria-modal="true" aria-labelledby="delete-title">
              <h2 id="delete-title">Delete everything?</h2>
              <p>Your talks, your patterns, and your clips are removed. This cannot be brought back.</p>
              <button className="ink-button" type="button" disabled={busy} onClick={() => void removeEverything()}>
                Delete my data
              </button>
              <button className="text-button" type="button" onClick={() => setSheet(null)}>
                Keep it
              </button>
            </section>
          ) : (
            <section className="sheet sheet-short" role="dialog" aria-modal="true" aria-labelledby="sign-in-title">
              <h2 id="sign-in-title">{account ? "Save your conversations" : "Sign in"}</h2>
              <p>We email you a code. No password.</p>
              <SignIn onDone={() => setSheet(null)} />
              <button className="text-button" type="button" onClick={() => setSheet(null)}>
                Not now
              </button>
            </section>
          )}
        </div>
      ) : null}
    </main>
  );
}
