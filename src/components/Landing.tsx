"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { Frequency } from "@/components/Frequency";
import { InfoIcon } from "@/components/icons";
import { Sheet } from "@/components/Sheet";

export function Landing() {
  const router = useRouter();
  const info = useRef<HTMLButtonElement>(null);
  const [about, setAbout] = useState(false);
  const [leaving, setLeaving] = useState(false);

  function begin(event: React.MouseEvent) {
    // A new tab, or someone who asked for less movement, goes straight there.
    if (event.metaKey || event.ctrlKey || event.shiftKey || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    event.preventDefault();
    setLeaving(true);
    window.setTimeout(() => router.push("/talk"), 320);
  }

  return (
    <main className="landing" data-leaving={leaving}>
      <header>
        <p className="name" aria-label="Sennie">sennie.</p>
        <button ref={info} type="button" aria-label="About Sennie" aria-haspopup="dialog" onClick={() => setAbout(true)}>
          <InfoIcon />
        </button>
      </header>
      <Frequency />
      <div className="intro">
        <h1>See. Listen. Create. Together.</h1>
        <p className="lead">An AI companion that listens, watches and creates with you. Share what you’re doing, explore something new, or simply talk.</p>
        <Link className="btn" href="/talk" onClick={begin}>
          Get started
        </Link>
        <p className="easy">No account needed to begin.</p>
      </div>
      <p className="power">Powered by GPT-6.3 Astra</p>
      {about ? (
        <Sheet title="About Sennie" from={info.current} onClose={() => setAbout(false)}>
          <p>Sennie is an AI, and so is its voice. What you share goes to OpenAI to be understood. You choose what is kept.</p>
          <ul className="options">
            <li>
              <Link href="/privacy">Privacy policy</Link>
            </li>
            <li>
              <Link href="/terms">Terms</Link>
            </li>
          </ul>
        </Sheet>
      ) : null}
    </main>
  );
}
