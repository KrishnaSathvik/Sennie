"use client";

import { useState } from "react";
import { Sheet } from "@/components/Sheet";
import { announceChange, enterCode, sendCode } from "@/lib/client/session";

/** Saves a guest's conversations to an email, or opens the account an email already has. A code, never a password. */
export function SignInSheet({ guest, onClose }: { guest: boolean; onClose: () => void }) {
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
        onClose();
      }
    } catch (error) {
      console.error("sign-in", error);
      setProblem(sent ? "That code didn’t work. Check it, or ask for a new one." : "That did not go through. Try again in a minute.");
    } finally {
      setBusy(false);
    }
  }

  function again() {
    setSent(null);
    setCode("");
    setProblem("");
  }

  return (
    <Sheet title={sent ? "Check your email" : guest ? "Save your conversations" : "Sign in"} onClose={onClose}>
      <p>{sent ? `We sent a six-digit code to ${email.trim()}.` : guest ? "Add your email to keep your conversations and open them on any device. We’ll send a code, so there’s no password." : "Enter your email and we’ll send a code, so there’s no password. It works for a new account too."}</p>
      <form onSubmit={submit}>
        {sent ? (
          <label className="field">
            <span>Code</span>
            <input key="code" className="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required autoFocus value={code} onChange={(event) => setCode(event.target.value)} />
          </label>
        ) : (
          <label className="field">
            <span>Email</span>
            <input key="email" type="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} />
          </label>
        )}
        {problem ? <p className="problem" role="alert">{problem}</p> : null}
        <div className="answers">
          <button className="btn" type="submit" disabled={busy}>
            {sent ? "Confirm" : "Send the code"}
          </button>
          {sent ? (
            <button className="btn quiet" type="button" onClick={again}>
              Change email or resend
            </button>
          ) : null}
        </div>
      </form>
    </Sheet>
  );
}
