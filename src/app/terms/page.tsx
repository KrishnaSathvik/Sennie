import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = { title: "Terms, Lilt" };

export default function TermsPage() {
  return (
    <main className="doc">
      <Link className="name" href="/">
        Lilt
      </Link>
      <h1>Terms</h1>
      <p className="draft">
        <b>Draft, needs the owner’s legal details.</b> Run by <mark>[company name]</mark>. Contact: <mark>[contact email]</mark>. In effect from <mark>[date]</mark>.
      </p>

      <h2>What Lilt is</h2>
      <p>Lilt is an AI you can talk to, play something for, or show what you are making. Its replies and its voice are made by AI.</p>

      <h2>What Lilt is not</h2>
      <p>Lilt is not therapy, and it does not give medical advice. It is not a crisis service and nobody is watching your talks. If you are in danger, call your local emergency number. In the US and Canada you can call or text 988 at any time. Elsewhere, <a href="https://findahelpline.com">findahelpline.com</a> lists free lines. Help numbers in Lilt were checked on December 13, 2026, and can change.</p>

      <h2>It can be wrong</h2>
      <p>Lilt can mishear, misread and make mistakes. Measurements marked “estimated” are estimates. Check anything that matters, and look at the sources when there are some.</p>

      <h2>What Lilt makes</h2>
      <p>Music, pictures, files and everything else it makes for you can have mistakes, or turn out close to something that exists. Check before you publish or rely on it.</p>

      <h2>What you send</h2>
      <ul>
        <li>What you send is yours. We use it to answer you and to show it back to you.</li>
        <li>Send only what you are allowed to share.</li>
        <li>If someone else can be heard or seen, ask them first. They should agree to it.</li>
        <li>Don’t use Lilt to hurt, watch or impersonate someone.</li>
      </ul>

      <h2>Limits</h2>
      <p>There is a daily limit on how much you can send. It resets the next day.</p>

      <h2>Stopping</h2>
      <p>
        You can stop any time and delete everything in <Link href="/settings">Settings</Link>. The <Link href="/privacy">privacy page</Link> says what we keep and who else handles it.
      </p>

      <h2>Credits</h2>
      <p>
        Piano sound: Salamander Grand Piano by Alexander Holm, <a href="https://creativecommons.org/licenses/by/3.0/">CC BY 3.0</a>, shortened and made smaller.
      </p>

      <footer>
        <Link href="/privacy">Privacy</Link>
        <Link href="/talk">Open Lilt</Link>
      </footer>
    </main>
  );
}
