"use client";

import { useState } from "react";
import { announceChange, enterCode, sendCode } from "@/lib/client/session";

export function SignIn({ onDone }: { onDone: () => void }) {
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [sent, setSent] = useState<"email" | "email_change" | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setProblem("");
    try {
      if (!sent) setSent(await sendCode(email.trim()));
      else {
        await enterCode(email.trim(), code.trim(), sent);
        announceChange();
        onDone();
      }
    } catch (error) {
      console.error("sign-in", error);
      setProblem(sent ? "That code didn’t work. Check it, or ask for a new one." : "That did not go through. Try again in a minute.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit}>
      {sent ? (
        <label className="field">
          <span>Code sent to {email.trim()}</span>
          <input
            key="code"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]{6}"
            maxLength={6}
            required
            autoFocus
            value={code}
            onChange={(event) => setCode(event.target.value)}
          />
        </label>
      ) : (
        <label className="field">
          <span>Your email</span>
          <input key="email" type="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} />
        </label>
      )}
      {problem ? <p role="alert">{problem}</p> : null}
      <button className="ink-button" type="submit" disabled={busy}>
        {sent ? "Save my conversations" : "Email me a code"}
      </button>
      {sent ? (
        <button
          className="text-button"
          type="button"
          onClick={() => {
            setSent(null);
            setCode("");
            setProblem("");
          }}
        >
          Use a different email, or get a new code
        </button>
      ) : null}
    </form>
  );
}
