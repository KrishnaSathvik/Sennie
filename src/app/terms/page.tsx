import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = { title: "Terms, Sennie" };

export default function TermsPage() {
  return (
    <main className="doc">
      <Link className="name" href="/" aria-label="Sennie">
        sennie.
      </Link>
      <h1>Terms</h1>
      <p className="draft">
        <b>Draft. The owner still has to fill in the marked parts and have it reviewed.</b> Sennie is run by <mark>[operator’s legal name and address]</mark>. Contact: <mark>[contact email]</mark>. In effect from <mark>[date]</mark>.
      </p>

      <h2>What Sennie is</h2>
      <p>Sennie is an AI companion you can talk to, play something for, or show what you’re making. Its replies and its voice are made by AI. You can begin without an account. An email lets you keep your conversations and open them on any device.</p>

      <h2>Who can use it</h2>
      <p>
        <mark>[Owner, with legal review: the minimum age, and any places where Sennie is not offered.]</mark>
      </p>

      <h2>What Sennie is not</h2>
      <p>Sennie is not a doctor, therapist, lawyer or financial adviser, and what it says does not replace one. It is not a crisis service, and nobody is watching your conversations. If you are in danger, call your local emergency number. In the US and Canada you can call or text 988 at any time. Elsewhere, <a href="https://findahelpline.com">findahelpline.com</a> lists free lines. Help numbers in Sennie were checked on December 13, 2026, and can change.</p>

      <h2>It can be wrong</h2>
      <p>AI makes mistakes. Sennie can mishear, misread and say something untrue with confidence. Measurements marked “estimated” are estimates. Check anything that matters, and look at the sources when there are some.</p>

      <h2>What Sennie makes</h2>
      <p>Music, pictures, files and everything else it makes for you can have mistakes, or turn out close to something that exists. Check before you publish or rely on it.</p>

      <h2>What you send</h2>
      <ul>
        <li>What you send is yours. We use it to answer you and to show it back to you, as the <Link href="/privacy">privacy policy</Link> describes.</li>
        <li>Send only what you are allowed to share.</li>
        <li>If someone else can be heard or seen, ask them first. They should agree to it.</li>
        <li>Don’t use Sennie to hurt, watch or impersonate someone.</li>
      </ul>

      <h2>Limits and availability</h2>
      <p>There is a daily limit on how much you can send and on how much Sennie can make. It resets the next day. Sennie depends on other services and may be slow, change or be unavailable at times, so keep your own copy of anything you can’t lose.</p>

      <h2>Stopping</h2>
      <p>
        You can stop any time and delete everything in <Link href="/settings">Settings</Link>. The <Link href="/privacy">privacy policy</Link> says what we keep and who else handles it.
      </p>

      <h2>The legal part</h2>
      <p>
        <mark>[Owner, with legal review: liability, governing law, how changes to these terms are announced, and when an account can be closed.]</mark>
      </p>

      <h2>Credits</h2>
      <p>
        Piano sound: Salamander Grand Piano by Alexander Holm, <a href="https://creativecommons.org/licenses/by/3.0/">CC BY 3.0</a>, shortened and made smaller.
      </p>

      <footer>
        <Link href="/privacy">Privacy policy</Link>
        <Link href="/settings">Settings</Link>
        <Link href="/talk">Open Sennie</Link>
      </footer>
    </main>
  );
}
