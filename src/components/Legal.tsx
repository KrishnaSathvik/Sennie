"use client";

import Link from "next/link";
import { AlertIcon, ChatIcon, ClockIcon, LockIcon, MailIcon, MicIcon, PatternsIcon, PersonIcon, SettingsIcon, SparkIcon, UploadIcon } from "@/components/icons";
import { Sheet } from "@/components/Sheet";
import { GUEST_DAYS } from "@/lib/guests";

type Text = { title: string; lead?: string; parts: { icon: React.ReactNode; name: string; text: React.ReactNode }[]; end?: string };

const CONTACT = <a href="mailto:hello@tekrislabs.com">hello@tekrislabs.com</a>;

/** Each of these is written once. The dialogs and the public pages at /privacy and /terms show the same words. */
const TEXTS = {
  privacy: {
    title: "Your privacy",
    lead: "Here’s how Sennie handles what you share.",
    parts: [
      { icon: <ChatIcon />, name: "Your conversations", text: `Normal conversations are saved until you delete them. Without an account, everything saved is also deleted if you don’t open Sennie for ${GUEST_DAYS} days. Adding an email keeps it. Live calls are saved as text with how long they lasted, not as sound. If you ask about something you play in a call, up to the last 30 seconds of the call’s sound is sent to OpenAI to be understood, then discarded. Private conversations aren’t saved to your history, memory or Patterns, and end when you close or refresh them.` },
      { icon: <SparkIcon />, name: "How Sennie works", text: "Your messages, recordings, photos, videos and live calls are processed by OpenAI to understand and respond to you, along with recent messages and any memory that helps. Web searches and links use Context.dev. Both follow their own privacy policies, and we can’t delete what they hold. Sennie’s voice is AI-generated." },
      { icon: <PatternsIcon />, name: "Memory and Patterns", text: "You can turn memory and activity measurements off at any time. Sennie still follows your current conversation, even when memory is off. If you delete a memory or a goal, we keep a scrambled trace so it isn’t saved again." },
      { icon: <LockIcon />, name: "Your data", text: "We store your choices, and your email if you add one. Unsent uploads, and recordings from a private reply that failed, may be held for up to about a day. If you seem to be in danger, we note that and your likely country to show the right help numbers. Nobody is alerted. Usage is counted by account and scrambled network address to maintain service limits. Your browser keeps your sign-in, theme and unsent messages." },
      { icon: <SettingsIcon />, name: "You’re in control", text: "You can delete any conversation, photo, video or recording. In Settings, you can correct or delete what Sennie remembers, export your data or delete your account, which can’t be undone." },
      { icon: <MailIcon />, name: "Who runs Sennie", text: <>Sennie is run by Tekris Labs. For questions about your data, write to {CONTACT}.</> },
    ],
    end: "Sennie has no ads or analytics trackers, and nobody watches your conversations live.",
  },
  terms: {
    title: "Terms of use",
    lead: "A few things to know when using Sennie.",
    parts: [
      { icon: <ChatIcon />, name: "Using Sennie", text: "Sennie is an AI companion for conversation, learning and creativity. You can start without creating an account." },
      { icon: <AlertIcon />, name: "AI can make mistakes", text: "Responses, measurements and generated content may be inaccurate, or resemble existing work. Check important information before relying on it. Sennie is not a substitute for professional advice or emergency services. If you’re in danger, call your local emergency number." },
      { icon: <UploadIcon />, name: "What you share", text: "Your content remains yours. Only share things you have permission to share, and respect other people’s privacy. Ask first if someone else can be seen or heard. Don’t use Sennie to harm, deceive, watch or impersonate others." },
      { icon: <ClockIcon />, name: "Usage and availability", text: "Sennie has daily usage limits and may occasionally be unavailable. Keep your own copy of anything important." },
      { icon: <PersonIcon />, name: "Your account", text: "You can stop using Sennie at any time, export your data or delete your account through Settings." },
      { icon: <MailIcon />, name: "Who runs Sennie", text: <>Sennie is run by Tekris Labs. For questions about these terms, write to {CONTACT}.</> },
    ],
  },
  private: {
    title: "Private conversations",
    parts: [
      { icon: <LockIcon />, name: "Not saved", text: "Nothing is added to your history, memory or Patterns. Sennie doesn’t access your past conversations." },
      { icon: <ClockIcon />, name: "Temporary by design", text: "Refreshing, closing or starting another conversation ends this one." },
      { icon: <MicIcon />, name: "Recordings aren’t kept", text: "Recordings are deleted after your reply. Failed recordings may be kept for up to about a day so you can retry." },
      { icon: <SparkIcon />, name: "AI processing still applies", text: "OpenAI processes what you share. Web searches use Context.dev. Daily usage limits still apply." },
    ],
  },
  contact: {
    title: "Contact",
    lead: "A question, an idea or something that isn’t working? Write to us.",
    parts: [
      { icon: <MailIcon />, name: "Email", text: CONTACT },
      { icon: <AlertIcon />, name: "If something went wrong", text: "Tell us what you were doing, what happened, and which phone or browser you use. Please leave out anything private." },
    ],
  },
} satisfies Record<string, Text>;

export type LegalId = keyof typeof TEXTS;

function Words({ lead, parts, end }: Text) {
  return (
    <>
      {lead ? <p>{lead}</p> : null}
      <dl className="facts marked">
        {parts.map(({ icon, name, text }) => (
          <div key={name}>
            <dt>
              {icon}
              {name}
            </dt>
            <dd>{text}</dd>
          </div>
        ))}
      </dl>
      {end ? <p>{end}</p> : null}
    </>
  );
}

/** Over whatever is open, and back to exactly that when it closes. */
export function LegalSheet({ id, onClose }: { id: LegalId; onClose: () => void }) {
  return (
    <Sheet
      title={TEXTS[id].title}
      onClose={onClose}
      foot={
        <button className="btn" type="button" onClick={onClose}>
          Done
        </button>
      }
    >
      <Words {...TEXTS[id]} />
    </Sheet>
  );
}

/** The same words at an address of their own, for anyone who comes from outside. */
export function LegalPage({ id }: { id: "privacy" | "terms" }) {
  return (
    <main className="doc">
      <Link className="name" href="/" aria-label="Sennie">
        sennie.
      </Link>
      <h1>{TEXTS[id].title}</h1>
      <Words {...TEXTS[id]} />
      <footer>
        {id === "privacy" ? <Link href="/terms">Terms of use</Link> : <Link href="/privacy">Privacy policy</Link>}
        <Link href="/settings">Settings</Link>
        <Link href="/talk">Open Sennie</Link>
      </footer>
    </main>
  );
}
