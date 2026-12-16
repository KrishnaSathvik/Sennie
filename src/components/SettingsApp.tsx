"use client";

import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { HelpLink } from "@/components/Help";
import { NextIcon } from "@/components/icons";
import { LegalSheet, type LegalId } from "@/components/Legal";
import { MiniRing } from "@/components/Ring";
import { Confirm, Sheet, Switch } from "@/components/Sheet";
import { Shell } from "@/components/Shell";
import { SignInSheet } from "@/components/SignIn";
import { ThemeSwitch } from "@/components/ThemeSwitch";
import { GUEST_DAYS } from "@/lib/guests";
import { logOut } from "@/lib/client/log-out";
import { forgetSpoken } from "@/lib/client/spoken";
import { announceChange, api, auth, CHANGED, choose, read, settings, write } from "@/lib/client/session";
import { Speaker, wakeAudio } from "@/lib/client/voice";
import { SAMPLE_MEMORIES } from "@/lib/sample";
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
  const [sheet, setSheet] = useState<"delete" | "sign-in" | LegalId | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [problem, setProblem] = useState("");
  const sample = useRef<Speaker | null>(null);

  useEffect(() => () => sample.current?.stop(), []);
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

  async function pick(voice: VoiceId) {
    void hear(voice);
    if (voice === me?.voice) return;
    await change({ voice });
    forgetSpoken(); // Replies that were read in the voice from before.
  }

  /** A sample made beforehand, so hearing it is free. Choosing a voice works without it too. */
  async function hear(voice: VoiceId) {
    sample.current?.stop();
    try {
      const context = wakeAudio(); // Right away: phones only allow it as part of the tap.
      const speaker = (sample.current = new Speaker(await context));
      const response = await fetch(`/voices/${voice}.mp3`);
      if (!response.ok) throw new Error(`sample ${response.status}`);
      await speaker.play(await response.arrayBuffer(), "");
    } catch (error) {
      console.warn("sample", String(error)); // Only the sample. The choice itself is saved either way.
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
    await logOut();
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
                  <button key={item.id} type="button" aria-pressed={me?.voice === item.id} onClick={() => me && void pick(item.id)}>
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
              {me ? <Memories paused={!me.memoryEnabled} /> : null}
            </div>
          </section>

          <section>
            <h2>Activity and measurements</h2>
            <div>
              <Switch name="Measure my recordings" note="Only when you practice speaking, singing or playing, or ask for it. Never an ordinary conversation." on={me?.insightsEnabled ?? false} onChange={(on) => me && void change({ insightsEnabled: on })} />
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
                  <span className="soft">Your conversations can only be opened in this browser, and are deleted if you don’t open Sennie for {GUEST_DAYS} days. Add an email to keep them and open them on any device.</span>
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
                    <button className="btn quiet" type="button" onClick={() => void leave("You’re logged out in this browser.")}>
                      Log out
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
                    Private conversations
                  </button>
                </li>
                <li>
                  <button type="button" aria-haspopup="dialog" onClick={() => setSheet("privacy")}>
                    Privacy policy
                  </button>
                </li>
                <li>
                  <button type="button" aria-haspopup="dialog" onClick={() => setSheet("terms")}>
                    Terms of use
                  </button>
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
              <p className="soft">Sennie is an AI companion that listens, watches and creates with you. Its replies and its voice are made by AI, and it can be wrong. Powered by GPT-6.3 Astra. Piano samples: Salamander Grand Piano by Alexander Holm (<a href="https://creativecommons.org/licenses/by/3.0/">CC BY 3.0</a>), edited.</p>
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
      ) : sheet ? (
        <LegalSheet id={sheet} onClose={() => setSheet(null)} />
      ) : null}
    </Shell>
  );
}

const KINDS: Record<Memory["kind"], string> = { person: "Someone in your life", ongoing_activity: "Something you’re doing", preference: "What you like", plan: "A plan", fact: "A fact" };

/** As many as fit without pushing the rest of Settings away. */
const FIRST = 5;

function Memories({ paused }: { paused: boolean }) {
  // Like the example in Patterns: made up, marked as such, and nothing done to it goes anywhere.
  const example = useSearchParams().get("example") !== null;
  const [list, setList] = useState<Memory[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState<Memory | null>(null);
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");

  useEffect(() => {
    let active = true;
    const load = () => {
      if (example) return setList(SAMPLE_MEMORIES);
      read<Memory[]>("memories").then((found) => active && setList(found ?? []), () => active && setFailed(true));
    };
    load();
    window.addEventListener(CHANGED, load);
    return () => {
      active = false;
      window.removeEventListener(CHANGED, load);
    };
  }, [example]);

  async function change(item: Memory, next: Partial<Pick<Memory, "content" | "enabled">> | null) {
    setBusy(true);
    setProblem("");
    try {
      if (next) {
        const saved = example ? { ...item, ...next } : await write<Memory>("PATCH", `memories/${item.id}`, next);
        setList((now) => now!.map((entry) => (entry.id === item.id ? saved : entry)));
      } else {
        if (!example) await write("DELETE", `memories/${item.id}`);
        setList((now) => now!.filter((entry) => entry.id !== item.id));
      }
      setOpen(null);
    } catch {
      setProblem(FAILED);
    } finally {
      setBusy(false);
    }
  }

  if (failed && !example) return <p className="soft small">Your notes did not load.</p>;
  if (!list) return null;
  if (list.length === 0 && !example)
    return (
      <>
        <p className="soft small">Nothing remembered yet. Useful details from your conversations will appear here.</p>
        <Link className="link" href="/settings?example" scroll={false}>
          Preview an example
        </Link>
      </>
    );
  const shown = all ? list : list.slice(0, FIRST);
  return (
    <div className="memories">
      <p className="soft small">
        <span>{example ? "Example, not yours" : paused ? "Memory is off, so these aren’t used" : "What Sennie remembers"}</span>
        {example ? (
          <Link href="/settings" scroll={false}>
            Exit example
          </Link>
        ) : null}
      </p>
      <ul>
        {shown.map((item) => (
          <li key={item.id}>
            <button type="button" aria-haspopup="dialog" data-off={paused || !item.enabled} onClick={() => (setProblem(""), setOpen(item))}>
              <span>
                {item.content}
                <small>
                  {KINDS[item.kind]}
                  {item.enabled ? "" : ", turned off"}
                </small>
              </span>
              <NextIcon />
            </button>
          </li>
        ))}
        {list.length > shown.length ? (
          <li>
            <button type="button" onClick={() => setAll(true)}>
              Show all {list.length}
            </button>
          </li>
        ) : null}
      </ul>
      {open ? <MemorySheet item={open} busy={busy} problem={problem} onChange={(next) => void change(open, next)} onClose={() => setOpen(null)} /> : null}
    </div>
  );
}

/** One memory: its words, whether it is used, and a way to be rid of it. */
function MemorySheet({ item, busy, problem, onChange, onClose }: { item: Memory; busy: boolean; problem: string; onChange: (next: Partial<Pick<Memory, "content" | "enabled">> | null) => void; onClose: () => void }) {
  const [content, setContent] = useState(item.content);
  const [enabled, setEnabled] = useState(item.enabled);
  return (
    <Sheet title="Edit memory" onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          const words = content.trim();
          if (!words) return;
          // Only what changed: new words mark it as corrected by them.
          const next = { ...(words !== item.content && { content: words }), ...(enabled !== item.enabled && { enabled }) };
          if (Object.keys(next).length > 0) onChange(next);
          else onClose();
        }}
      >
        <label className="field">
          <span>What should Sennie remember?</span>
          <textarea maxLength={300} required value={content} onChange={(event) => setContent(event.target.value)} />
        </label>
        <Switch name="Use this memory" note="When it’s off, Sennie keeps it but doesn’t use it." on={enabled} onChange={setEnabled} />
        {problem ? <p className="problem" role="alert">{problem}</p> : null}
        <div className="answers">
          <button className="btn" type="submit" disabled={busy}>
            Save
          </button>
          <button className="btn quiet grave" type="button" disabled={busy} onClick={() => onChange(null)}>
            Delete
          </button>
        </div>
      </form>
    </Sheet>
  );
}
