"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Frequency } from "@/components/Frequency";
import { LegalSheet, type LegalId } from "@/components/Legal";

/** Each opens over the page. Its address is for a new tab. */
const ABOUT: { id: LegalId; name: string; href: string }[] = [
  { id: "privacy", name: "Privacy", href: "/privacy" },
  { id: "terms", name: "Terms", href: "/terms" },
  { id: "contact", name: "Contact", href: "mailto:hello@tekrislabs.com" },
];

const PRODUCT_HUNT = "https://www.producthunt.com/products/sennie?embed=true&utm_source=badge-featured&utm_medium=badge&utm_campaign=badge-sennie";

const elsewhere = (event: React.MouseEvent) => event.metaKey || event.ctrlKey || event.shiftKey;

export function Landing() {
  const router = useRouter();
  const [leaving, setLeaving] = useState(false);
  const [sheet, setSheet] = useState<LegalId | null>(null);

  function begin(event: React.MouseEvent) {
    // A new tab, or someone who asked for less movement, goes straight there.
    if (elsewhere(event) || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    event.preventDefault();
    setLeaving(true);
    window.setTimeout(() => router.push("/talk"), 320);
  }

  return (
    <>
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
            {ABOUT.map(({ id, name, href }) => (
              <a
                key={id}
                href={href}
                aria-haspopup="dialog"
                onClick={(event) => {
                  if (elsewhere(event)) return;
                  event.preventDefault();
                  setSheet(id);
                }}
              >
                {name}
              </a>
            ))}
          </nav>
          <a className="hunt" href={PRODUCT_HUNT} target="_blank" rel="noopener noreferrer" aria-label="Sennie on Product Hunt, opens in a new tab">
            {["light", "dark"].map((theme) => (
              // eslint-disable-next-line @next/next/no-img-element
              <img key={theme} className={theme} src={`/product-hunt/${theme}`} alt="Find us on Product Hunt" width={185} height={40} loading="lazy" />
            ))}
          </a>
          <p>
            <span>Made by Krishna.</span> <span>Powered by GPT-6.3 Astra</span>
          </p>
        </footer>
      </div>
      {sheet ? <LegalSheet id={sheet} onClose={() => setSheet(null)} /> : null}
    </>
  );
}
