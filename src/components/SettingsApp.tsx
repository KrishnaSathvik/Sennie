"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { HelpLink } from "@/components/Help";
import { MiniRing } from "@/components/Ring";
import { Confirm, Sheet, Switch } from "@/components/Sheet";
import { Shell } from "@/components/Shell";
import { SignIn } from "@/components/SignIn";
import { announceChange, api, auth, CHANGED, consent, read, write } from "@/lib/client/session";
import type { Me, Memory, VoiceId } from "@/lib/types";

const VOICES: { id: VoiceId; name: string; note: string; rough: number }[] = [
  { id: "calm", name: "Calm", note: "Warm, unhurried", rough: 0.07 },
  { id: "playful", name: "Playful", note: "A smile in it", rough: 0.16 },
  { id: "neutral", name: "Neutral", note: "Even and clear", rough: 0.012 },
];
const NEW: Me = { voice: "calm", memoryEnabled: true, insightsEnabled: true };
const FAILED = "That did not save. Try again.";

export function SettingsApp() {
  // undefined while loading, null when nobody has talked on this phone yet.
  const [account, setAccount] = useState<{ email: string | null } | null | undefined>(undefined);
  const [me, setMe] = useState<Me>(NEW);
  const [sheet, setSheet] = useState<"delete" | "sign-in" | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [problem, setProblem] = useState("");

  useEffect(() => {
    let active = true;
    async function load() {
      const { data } = await auth().getSession();
      const found = await read<Me>("me").catch(() => {
        if (active) setNote("Your settings did not load. Check your connection and open this page again.");
        return null;
      });
      if (!active) return;
      const user = data.session?.user;
      setAccount(user ? { email: user.is_anonymous ? null : (user.email ?? null) } : null);
      setMe(found ?? NEW);
    }
    void load();
    window.addEventListener(CHANGED, load);
    return () => {
      active = false;
      window.removeEventListener(CHANGED, load);
    };
  }, []);

  async function change(next: Partial<Me>) {
    const before = me;
    setMe({ ...me, ...next });
    setNote("");
    try {
      setMe(await write<Me>("PATCH", "me", next));
      if (next.memoryEnabled !== undefined) consent("memory", next.memoryEnabled);
      if (next.insightsEnabled !== undefined) consent("insights", next.insightsEnabled);
    } catch {
      setMe(before);
      setNote(FAILED);
    }
  }

  async function download() {
    setBusy(true);
    setNote("");
    try {
      const response = await api("me/export");
      if (!response.ok) throw new Error(String(response.status));
      const link = document.createElement("a");
      link.href = URL.createObjectURL(await response.blob());
      link.download = "lilt-export.json";
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
      setNote("Your data is downloading. The links to your recordings in it work for a day.");
    } catch {
      setNote("The export did not finish. Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function leave(message: string) {
    await auth().signOut({ scope: "local" });
    setSheet(null);
    setNote(message);
    announceChange();
  }

  async function removeEverything() {
    setBusy(true);
    setProblem("");
    try {
      await write("DELETE", "me");
      await leave("Everything is gone: your talks, your patterns and your recordings.");
    } catch {
      setProblem("That did not finish, so some of your data may still be here. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Shell>
      <main className="page">
        <div className="narrow">
          <h1>Settings</h1>
          <p role="status" className="lead">
            {note}
          </p>

          <section style={{ marginTop: 32 }}>
            <h2>Lilt’s voice</h2>
            <div className="voices" role="group" aria-label="Lilt’s voice">
              {VOICES.map((item, index) => (
                <button key={item.id} type="button" aria-pressed={me.voice === item.id} disabled={!account} onClick={() => void change({ voice: item.id })}>
                  <MiniRing radius={37} seed={index * 2 + 1} rough={item.rough} />
                  <b>{item.name}</b>
                  <small>{item.note}</small>
                </button>
              ))}
            </div>
            {account === null ? <p className="soft small" style={{ marginTop: 12 }}>You can change these after your first talk.</p> : null}
          </section>

          <section>
            <h2>What Lilt remembers</h2>
            <Switch name="Memory" note="Keeps short notes from your talks, so you don’t have to explain things twice." on={me.memoryEnabled} disabled={!account} onChange={(on) => void change({ memoryEnabled: on })} />
            {account ? <Memories paused={!me.memoryEnabled} /> : null}
          </section>

          <section>
            <h2>Patterns</h2>
            <Switch name="Measure my recordings" note="Only when you practise speaking, singing or playing, or ask for it. Never an ordinary talk." on={me.insightsEnabled} disabled={!account} onChange={(on) => void change({ insightsEnabled: on })} />
          </section>

          <section>
            <h2>Your talks</h2>
            <p className="lead">
              {account?.email ? `Saved to ${account.email}.` : account ? "They’re only reachable from this browser until you save them with an email." : "Nothing is saved on this phone yet. If you have an email with Lilt, sign in."}
            </p>
            <div className="acts">
              {account?.email ? (
                <button className="btn quiet" type="button" onClick={() => void leave("You’re signed out on this phone.")}>
                  Sign out
                </button>
              ) : (
                <button className="btn" type="button" disabled={account === undefined} onClick={() => setSheet("sign-in")}>
                  {account ? "Save my talks" : "Sign in"}
                </button>
              )}
              {account ? (
                <button className="btn quiet" type="button" disabled={busy} onClick={() => void download()}>
                  Export my data
                </button>
              ) : null}
            </div>
          </section>

          <section>
            <h2>Privacy</h2>
            <p className="lead">Lilt is an AI, and so is its voice. Your recordings go to OpenAI to be understood, and are kept so you can play them back. Lilt does not keep private talks.</p>
            <div className="acts" style={{ gap: 20 }}>
              <Link className="link" href="/privacy">
                Privacy
              </Link>
              <Link className="link" href="/terms">
                Terms
              </Link>
              <HelpLink className="link" />
            </div>
            {account ? (
              <div className="acts">
                <button className="btn quiet" type="button" onClick={() => setSheet("delete")}>
                  Delete everything
                </button>
              </div>
            ) : null}
          </section>
        </div>
      </main>

      {sheet === "delete" ? (
        <Confirm
          title="Delete everything?"
          text="Your talks, patterns, notes and recordings are removed, and your account with them. This can’t be undone."
          yes="Delete everything"
          no="Keep it"
          busy={busy}
          problem={problem}
          onYes={() => void removeEverything()}
          onClose={() => setSheet(null)}
        />
      ) : sheet === "sign-in" ? (
        <Sheet title={account ? "Keep your talks" : "Sign in"} onClose={() => setSheet(null)}>
          <p>Add your email and your talks follow you to any phone. We send a code, no password.</p>
          <SignIn onDone={() => setSheet(null)} />
          <button className="btn quiet" type="button" onClick={() => setSheet(null)}>
            Not now
          </button>
        </Sheet>
      ) : null}
    </Shell>
  );
}

const KINDS: Record<Memory["kind"], string> = { person: "Someone in your life", ongoing_activity: "Something you’re doing", preference: "What you like", plan: "A plan", fact: "A fact" };

function Memories({ paused }: { paused: boolean }) {
  const [list, setList] = useState<Memory[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [editing, setEditing] = useState<Memory | null>(null);
  const [problem, setProblem] = useState("");

  useEffect(() => {
    let active = true;
    read<Memory[]>("memories").then((found) => active && setList(found ?? []), () => active && setFailed(true));
    return () => {
      active = false;
    };
  }, []);

  async function change(item: Memory, next: Partial<Pick<Memory, "content" | "enabled">> | null) {
    setProblem("");
    try {
      if (next) {
        const saved = await write<Memory>("PATCH", `memories/${item.id}`, next);
        setList((all) => all!.map((entry) => (entry.id === item.id ? saved : entry)));
      } else {
        await write("DELETE", `memories/${item.id}`);
        setList((all) => all!.filter((entry) => entry.id !== item.id));
      }
      setEditing(null);
    } catch {
      setProblem(FAILED);
    }
  }

  if (failed) return <p className="soft small">Your notes did not load.</p>;
  if (!list) return null;
  if (list.length === 0) return <p className="soft small">No notes yet.</p>;
  return (
    <>
      {paused ? <p className="soft small">Memory is off. These are kept but not used.</p> : null}
      {problem && !editing ? <p className="problem small" role="alert">{problem}</p> : null}
      <ul>
        {list.map((item) => (
          <li className="memory" key={item.id} data-off={!item.enabled}>
            <p>{item.content}</p>
            <div className="under">
              <span className="soft small">{KINDS[item.kind]}</span>
              <button type="button" aria-label={`Edit: ${item.content}`} onClick={() => setEditing(item)}>
                Edit
              </button>
              <button type="button" aria-label={`${item.enabled ? "Stop using" : "Use"}: ${item.content}`} onClick={() => void change(item, { enabled: !item.enabled })}>
                {item.enabled ? "Turn off" : "Turn on"}
              </button>
              <button type="button" aria-label={`Delete: ${item.content}`} onClick={() => void change(item, null)}>
                Delete
              </button>
            </div>
          </li>
        ))}
      </ul>
      {editing ? (
        <Sheet title="Put it right" onClose={() => setEditing(null)}>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              const content = String(new FormData(event.currentTarget).get("content")).trim();
              if (content) void change(editing, { content });
            }}
          >
            <label className="field">
              <span>What should Lilt remember?</span>
              <textarea name="content" maxLength={300} required defaultValue={editing.content} />
            </label>
            {problem ? <p className="problem" role="alert">{problem}</p> : null}
            <button className="btn">Save</button>
          </form>
        </Sheet>
      ) : null}
    </>
  );
}
