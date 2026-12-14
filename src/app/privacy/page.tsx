import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = { title: "Privacy, Lilt" };

export default function PrivacyPage() {
  return (
    <main className="doc">
      <Link className="name" href="/">
        Lilt
      </Link>
      <h1>Privacy</h1>
      <p className="draft">
        <b>Draft, needs the owner’s legal details.</b> Run by <mark>[company name]</mark>. Contact: <mark>[contact email]</mark>. In effect from <mark>[date]</mark>.
      </p>

      <h2>What happens when you send something</h2>
      <p>Your recording, video, photo or typed message goes to our server and from there to OpenAI, which works out what was said and how it sounded or looked. OpenAI also writes the reply and makes the voice you hear. The voice is AI. No person is speaking.</p>
      <p>Along with your message we send a little of what came before, such as your last few turns and, if memory is on, the notes Lilt keeps about you.</p>
      <p>Once you have had a few talks, we may also send OpenAI a short summary of your patterns so it can write the “Looking back” note.</p>

      <h2>When Lilt looks something up</h2>
      <p>Only a short search query goes to a search service called Context.dev. Your recording and your conversation do not. If you type a web address and ask about it, that address goes to Context.dev too, so it can fetch the page.</p>

      <h2>When Lilt makes something</h2>
      <p>Music, quizzes, pictures, files and the rest are made by OpenAI from your talk. If it is about a recording or photo you sent, that can go along again. Playing, changing and downloading them happens on your phone, and so does the tuner: what it hears is not sent or kept.</p>

      <h2>What we keep</h2>
      <ul>
        <li>Your recordings, videos and photos, in private storage. Nobody can open them with a plain web address.</li>
        <li>What you said and typed, what Lilt answered, and what it noticed.</li>
        <li>What Lilt made for you, how you left it, such as your answers in a quiz, and how your recorded tries went.</li>
        <li>Measurements such as pace or tempo, when you practise something or ask for them, unless you turn that off. Ordinary talks are not measured. Talks about danger, health or other painful things are never measured, remembered or counted in Patterns.</li>
        <li>Short notes about you, unless you turn memory off. When you delete one, we keep a scrambled trace of its words, not the words, so Lilt does not write it down again by itself.</li>
        <li>If it sounds like you may be in danger: what kind, and the country your phone’s clock or your words point to, so the right help numbers show. Nobody is told.</li>
        <li>Your email, if you add one, and the choices you make in Settings.</li>
        <li>How much each reply cost us, and a daily count for each account and network address. The address itself is scrambled, not stored as it is.</li>
      </ul>
      <p>When you play something back, your browser gets a link that stops working after five minutes.</p>

      <h2>Private talks</h2>
      <p>In a private talk we keep no history, notes, patterns or measurements, and your recording is deleted after the reply. It still goes to OpenAI to be understood, and we still count that a reply was made. If a reply fails, the recording waits so you can try again. It is deleted when the retry works or when you tap Discard, and otherwise within about a day.</p>

      <h2>Your choices</h2>
      <p>
        In <Link href="/settings">Settings</Link> you can turn memory and measuring off, read, change or delete each note, download everything we hold about you, and delete everything. Deleting removes your recordings and your account, and cannot be undone. Links to your recordings inside a download work for a day.
      </p>
      <p>You can also delete one turn or one talk. What was made from it goes too.</p>

      <h2>Other people</h2>
      <p>If someone else can be heard or seen in what you send, ask them first. They should agree to it.</p>

      <footer>
        <Link href="/terms">Terms</Link>
        <Link href="/talk">Open Lilt</Link>
      </footer>
    </main>
  );
}
