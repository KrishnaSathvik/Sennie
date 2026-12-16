"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Frequency } from "@/components/Frequency";

export function Landing() {
  const router = useRouter();
  const [leaving, setLeaving] = useState(false);

  function begin(event: React.MouseEvent) {
    // A new tab, or someone who asked for less movement, goes straight there.
    if (event.metaKey || event.ctrlKey || event.shiftKey || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    event.preventDefault();
    setLeaving(true);
    window.setTimeout(() => router.push("/talk"), 320);
  }

  return (
    <div className="landing" data-leaving={leaving}>
      <header>
        <p className="name" aria-label="Sennie">sennie.</p>
      </header>
      <Frequency />
      <main className="intro">
        <h1>See. Listen. Create. Together.</h1>
        <p className="lead">An AI companion you can talk to, play music for and share your world with. Learn something new, create together, or simply have a conversation.</p>
        <Link className="btn" href="/talk" onClick={begin}>
          Get started
        </Link>
        <p className="easy">No account needed to begin.</p>
      </main>
      <footer>
        <nav aria-label="About this site">
          <Link href="/privacy">Privacy</Link>
          <Link href="/terms">Terms</Link>
          <a href="mailto:hello@tekrislabs.com">Contact</a>
        </nav>
        <p>
          <span>Made by Krishna.</span> <span>Powered by GPT-6.3 Astra</span>
        </p>
      </footer>
    </div>
  );
}
