"use client";

import { useEffect } from "react";

/** iPhones lay the keyboard over the page and do not say so in CSS. This does: --keyboard is how much of the bottom it covers. */
export function Keyboard() {
  useEffect(() => {
    const seen = window.visualViewport;
    if (!seen) return;
    let covered = 0;
    const measure = () => {
      const now = seen.scale > 1.01 ? 0 : Math.round(innerHeight - seen.height); // Zoomed in, less is seen for another reason.
      const next = now > 80 ? now : 0;
      if (next === covered) return;
      covered = next;
      document.documentElement.style.setProperty("--keyboard", `${next}px`);
      if (next) window.scrollTo(0, 0); // The page was pushed up to make room, which it has now made itself.
    };
    seen.addEventListener("resize", measure);
    return () => seen.removeEventListener("resize", measure);
  }, []);
  return null;
}
