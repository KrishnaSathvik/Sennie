"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { HelpLink } from "@/components/Help";
import { MiniRing } from "@/components/Ring";
import { Confirm, Sheet, Switch } from "@/components/Sheet";
import { Shell } from "@/components/Shell";
import { PrivateSheet } from "@/components/PrivacyNotes";
import { SignInSheet } from "@/components/SignIn";
import { ThemeSwitch } from "@/components/ThemeSwitch";
import { forget } from "@/lib/client/drafts";
import { forgetSpoken } from "@/lib/client/spoken";
import { announceChange, api, auth, CHANGED, choose, read, settings, write } from "@/lib/client/session";
import type { Me, Memory, VoiceId } from "@/lib/types";

const VOICES: { id: VoiceId; name: string; note: string; rough: number }[] = [
  { id: "calm", name: "Calm", note: "Warm, unhurried", rough: 0.07 },
  { id: "playful", name: "Playful", note: "A smile in it", rough: 0.16 },
  { id: "neutral", name: "Neutral", note: "Even and clear", rough: 0.012 },
];
const FAILED = "That did not save. Try again.";

export function SettingsApp() {
  // undefined while loading, null when nobody has talked in this browser yet.
  const [account, setAccount] = useState<{ email: string | null } | null | undefined>(undefined);
  const [me, setMe] = useState<Me | null>(null);
  const [sheet, setSheet] = useState<"delete" | "sign-in" | "private" | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [problem, setProblem] = useState("");

  useEffect(() => {
    let active = true;
    async function load() {
      const { data } = await auth().getSession();
      const found = await settings().catch(() => {
        if (active) setNote("Your settings did not load. Check your connection and open this page again.");
        return null;
      });
      if (!active) return;
      const user = data.session?.user;
      setAccount(user ? { email: user.is_anonymous ? null : (user.email ?? null) } : null);
      if (found) setMe(found);
    }
    void load();
    window.addEventListener(CHANGED, load);
    return () => {
      active = false;
      window.removeEventListener(CHANGED, load);
    };
  }, []);

  async function change(next: Partial<Me>) {
    const before = me!;
    setMe({ ...before, ...next });
    setNote("");
    try {
      await choose(next);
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
      link.download = "sennie-export.json";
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
    forget();
    forgetSpoken();
    setSheet(null);
    setNote(message);
    announceChange();
  }

  async function removeEverything() {
    setBusy(true);
    setProblem("");
    try {
      await write("DELETE", "me");
      await leave("Everything is gone: your conversations, your Patterns and your recordings.");
    } catch {
      setProblem("That did not finish, so some of your data may still be here. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Shell>
      <main className="page">
        <div className="narrow settings">
          <h1>Settings</h1>
          <p role="status" className="lead">
            {note}
          </p>

          <section>
            <h2>Appearance</h2>
            <div>
              <ThemeSwitch />
            </div>
          </section>

          <section>
            <h2>Voice</h2>
            <div>
              <div className="voices" role="group" aria-label="Sennie’s voice">
                {VOICES.map((item, index) => (
                  <button key={item.id} type="button" aria-pressed={me?.voice === item.id} onClick={() => me && void change({ voice: item.id })}>
                    <MiniRing radius={37} seed={index * 2 + 1} rough={item.rough} />
                    <b>{item.name}</b>
                    <small>{item.note}</small>
                  </button>
                ))}
              </div>
            </div>
          </section>

          <section>
            <h2>Memory</h2>
            <div>
              <Switch name="Remember things about me" note="Sennie can remember useful details across conversations. Turning this off doesn’t affect its understanding of your current conversation." on={me?.memoryEnabled ?? false} onChange={(on) => me && void change({ memoryEnabled: on })} />
              {account && me ? <Memories paused={!me.memoryEnabled} /> : null}
            </div>
          </section>

          <section>
            <h2>Activity and measurements</h2>
            <div>
              <Switch name="Measure my recordings" note="Only when you practice speaking, singing or playing, or ask for it. Never an ordinary conversation." on={me?.insightsEnabled ?? false} onChange={(on) => me && void change({ insightsEnabled: on })} />
              <Link className="link" href="/patterns">
                Open Patterns
              </Link>
            </div>
          </section>

          <section>
            <h2>Account</h2>
            <div>
              {account?.email ? (
                <p>
                  <b>Signed in</b>
                  <span className="soft">{account.email}</span>
                </p>
              ) : account ? (
                <p>
                  <b>Not signed in</b>
                  <span className="soft">Your conversations can only be opened in this browser. Add an email to keep them and open them on any device.</span>
                </p>
              ) : account === null ? (
                <p>
                  <b>No saved conversations yet</b>
                  <span className="soft">You don’t need an account to begin. What you choose here is used from your first conversation.</span>
                </p>
              ) : null}
              {account === undefined ? null : (
                <div className="acts">
                  {account?.email ? (
                    <button className="btn quiet" type="button" onClick={() => void leave("You’re signed out in this browser.")}>
                      Sign out
                    </button>
                  ) : (
                    <button className="btn quiet" type="button" onClick={() => setSheet("sign-in")}>
                      {account ? "Save your conversations" : "Sign in"}
                    </button>
                  )}
                </div>
              )}
            </div>
          </section>

          <section>
            <h2>Data and privacy</h2>
            <div>
              <p className="soft">What you share goes to OpenAI to be understood. Your conversations and recordings are kept so you can come back to them, until you delete them. Private conversations are not.</p>
              <ul className="options">
                <li>
                  <button type="button" aria-haspopup="dialog" onClick={() => setSheet("private")}>
                    How private conversations work
                  </button>
                </li>
                <li>
                  <Link href="/privacy">Privacy policy</Link>
                </li>
                <li>
                  <Link href="/terms">Terms</Link>
                </li>
                {account ? (
                  <>
                    <li>
                      <button type="button" disabled={busy} onClick={() => void download()}>
                        Export my data
                      </button>
                    </li>
                    <li>
                      <button className="grave" type="button" aria-haspopup="dialog" onClick={() => setSheet("delete")}>
                        Delete everything
                      </button>
                    </li>
                  </>
                ) : null}
              </ul>
            </div>
          </section>

          <section>
            <h2>About Sennie</h2>
            <div>
              <p className="soft">Sennie is an AI companion that listens, watches and creates with you. Its replies and its voice are made by AI, and it can be wrong. Powered by GPT-6.3 Astra.</p>
              <HelpLink className="link" />
            </div>
          </section>
        </div>
      </main>

      {sheet === "delete" ? (
        <Confirm
          title="Delete everything?"
          text="Your conversations, Patterns, notes and recordings are removed, and your account with them. This can’t be undone."
          yes="Delete everything"
          no="Keep it"
          busy={busy}
          problem={problem}
          onYes={() => void removeEverything()}
          onClose={() => setSheet(null)}
        />
      ) : sheet === "sign-in" ? (
        <SignInSheet guest={!!account} onClose={() => setSheet(null)} />
      ) : sheet === "private" ? (
        <PrivateSheet onClose={() => setSheet(null)} />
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
        <Sheet title="Edit this note" onClose={() => setEditing(null)}>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              const content = String(new FormData(event.currentTarget).get("content")).trim();
              if (content) void change(editing, { content });
            }}
          >
            <label className="field">
              <span>What should Sennie remember?</span>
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
