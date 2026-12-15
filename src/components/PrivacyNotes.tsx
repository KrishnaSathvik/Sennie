"use client";

import Link from "next/link";
import { Sheet } from "@/components/Sheet";

/** The whole of what "private" does and does not do. The privacy page says the same. */
export function PrivateSheet({ onClose }: { onClose: () => void }) {
  return (
    <Sheet title="How private conversations work" onClose={onClose}>
      <dl className="facts">
        <div>
          <dt>Nothing is added to your history</dt>
          <dd>No saved conversation, no memory notes, no measurements, nothing in Patterns.</dd>
        </div>
        <div>
          <dt>Sennie only knows this conversation</dt>
          <dd>It follows along from what is on this page. It doesn’t read your saved conversations or memory notes.</dd>
        </div>
        <div>
          <dt>It lives only in this open page</dt>
          <dd>You can look at your Patterns or Settings and come back to it from the menu. Refreshing or closing the page ends it, and so does starting another one. Then it can’t be opened again. Anything you had not sent goes with it.</dd>
        </div>
        <div>
          <dt>Recordings are deleted after the reply</dt>
          <dd>If a reply fails, yours is held so you can retry. It’s deleted when the retry works or you discard it, and otherwise within about a day.</dd>
        </div>
        <div>
          <dt>It is still processed by AI</dt>
          <dd>What you share goes through Sennie’s server to OpenAI to be understood and answered. When you talk live, the sound goes straight from your browser to OpenAI, and Sennie doesn’t keep it. If something needs looking up, a search query or web address goes to Context.dev.</dd>
        </div>
        <div>
          <dt>Usage is still counted</dt>
          <dd>We count that a reply was made and what it cost, not what was said.</dd>
        </div>
      </dl>
      <Link className="link" href="/privacy">
        Privacy policy
      </Link>
    </Sheet>
  );
}
