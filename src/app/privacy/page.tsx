import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = { title: "Privacy policy, Sennie" };

export default function PrivacyPage() {
  return (
    <main className="doc">
      <Link className="name" href="/" aria-label="Sennie">
        sennie.
      </Link>
      <h1>Privacy policy</h1>
      <p className="draft">
        <b>Draft. The owner still has to fill in the marked parts and have it reviewed.</b> Sennie is run by <mark>[operator’s legal name and address]</mark>. Privacy questions: <mark>[contact email]</mark>. In effect from <mark>[date]</mark>.
      </p>

      <h2>In short</h2>
      <ul>
        <li>What you share goes to OpenAI so Sennie can understand it and answer.</li>
        <li>Normal conversations are kept until you delete them. Private ones are not kept.</li>
        <li>You can turn memory and measuring off, export your data and delete everything in <Link href="/settings">Settings</Link>.</li>
        <li>Sennie has no ads and no analytics trackers, and nobody is watching your conversations live.</li>
      </ul>

      <h2>Four things that are easy to mix up</h2>
      <dl className="facts">
        <div>
          <dt>Conversation context</dt>
          <dd>What Sennie uses to follow the conversation you’re having now: your last few messages and, in a long conversation, a few earlier ones that still matter, such as how it began, something you asked of it or a correction. It is sent along with each message and is not stored as anything new. It works whether memory is on or off.</dd>
        </div>
        <div>
          <dt>Memory</dt>
          <dd>Useful details Sennie remembers across conversations: short notes about you, and your earlier conversations it can look back on. Only while memory is on. You can see, change and delete each note in Settings.</dd>
        </div>
        <div>
          <dt>Patterns</dt>
          <dd>Your activities, and measurements such as pace or tempo, gathered over time while measuring is on.</dd>
        </div>
        <div>
          <dt>Private conversations</dt>
          <dd>Temporary conversations. Sennie follows one only from what is on the open page, and it adds nothing to your saved history, memory or Patterns. It is still processed by OpenAI, and a recording can be held briefly so a failed reply can be retried, as described below.</dd>
        </div>
      </dl>

      <h2>What happens when you share something</h2>
      <p>Your recording, video, photo or message goes to Sennie’s server and from there to OpenAI. OpenAI’s models work out what was said, how it sounded or looked, write the reply and make the voice. The voice is AI. No person is speaking. If you ask to hear a reply again, or ask about a photo, video or recording from earlier, that goes to OpenAI once more.</p>
      <p>When you talk live with the voice button, the sound of your microphone goes from your browser straight to OpenAI while the call is on, and the voice that answers comes back the same way. The call ends when you tap End, leave the page, are quiet for a while or reach the daily limit. Sennie does not keep the sound of a call. What you both said is written down as text, and kept in your conversation unless it’s private. During the call a small OpenAI model also reads that text, only to notice when you may be in danger, so the right help numbers show.</p>
      <p>With each message, and when a call begins, Sennie also sends its conversation context and, if memory is on, the notes it keeps about you and some of your earlier activity when it helps. It may send OpenAI a short summary of your Patterns to write the “Looking back” note.</p>
      <p>If something needs looking up, only a short search query goes to a search service called Context.dev. If you give a web address and ask about it, that address goes there too. Your recordings do not.</p>
      <p>Music, quizzes, pictures and files are made by OpenAI from your conversation, and from a recording or photo when they are about one. Playing and changing them happens in your browser. So does the tuner: what it hears is not sent or kept.</p>
      <p>OpenAI and Context.dev handle what they receive under their own policies. We can’t delete it from their systems for you. <mark>[Owner: name the hosting, database and email providers and where the data is stored, and link each provider’s policy.]</mark></p>

      <h2>What a normal conversation keeps, and why</h2>
      <dl className="facts">
        <div>
          <dt>Your recordings, videos, photos and messages, and Sennie’s replies</dt>
          <dd>So you can come back to them. Files sit in private storage, and a link to one stops working after five minutes.</dd>
        </div>
        <div>
          <dt>What Sennie noticed, looked at and made for you</dt>
          <dd>So it can show you where something came from, and pick up where you left off. This includes your quiz answers and recorded tries.</dd>
        </div>
        <div>
          <dt>Memory: short notes about you</dt>
          <dd>So you don’t have to explain things twice. Turning memory off stops new notes, stops Sennie using old ones and stops it looking back at other conversations. It still follows the conversation you’re in. When you delete a note we keep a scrambled trace of its words, so Sennie doesn’t write it down again.</dd>
        </div>
        <div>
          <dt>Measurements, such as pace or tempo</dt>
          <dd>For Patterns. Only when you practice speaking, singing or playing, or ask for it, and only while measuring is on. Conversations about danger, health or other painful things are never measured, remembered or counted in Patterns.</dd>
        </div>
        <div>
          <dt>Signs that you may be in danger</dt>
          <dd>What kind, and the country your device’s time zone or your words point to, so the right help numbers show. Nobody is told.</dd>
        </div>
        <div>
          <dt>Your email, if you add one, and your choices</dt>
          <dd>To sign you in and to respect your settings. Without an email, your account lives only in this browser.</dd>
        </div>
        <div>
          <dt>Usage</dt>
          <dd>What each reply cost, and a daily count for each account and network address, so limits hold. The address is scrambled before it is stored.</dd>
        </div>
      </dl>
      <p>Your browser itself keeps your sign-in, your theme and, before your first conversation, the preferences you choose. The words of a message you have not finished, or one still being answered, stay in that browser tab until you send them, clear them or close it.</p>

      <h2>Private conversations</h2>
      <p>A private conversation lives only in the open page, and so does anything you have not sent in it. Sennie follows it from what is on that page and never reads your saved conversations or memory notes for it. Refreshing or closing the page ends it. It adds nothing to your history, memory, measurements or Patterns, and your recording is deleted after the reply. It still goes to OpenAI to be understood, and a search query or web address can still go to Context.dev. We still count that a reply was made and what it cost.</p>
      <p>If a reply fails, the recording is held so you can retry. It is deleted when the retry works or when you tap Discard, and otherwise within about a day.</p>

      <h2>How long we keep things</h2>
      <p>A normal conversation stays until you delete it. Uploads that were never sent are removed within about a day. <mark>[Owner: say how long backups and server logs last, and what happens to guest accounts nobody returns to.]</mark></p>

      <h2>Your choices</h2>
      <p>
        In <Link href="/settings">Settings</Link> you can turn memory and measuring off, change or delete each note, export the data in your account, and delete everything. Links to recordings inside an export work for a day. Deleting everything removes your recordings and your account and can’t be undone. You can also delete one message or one conversation, and what was made from it goes too.
      </p>
      <p>
        <mark>[Owner, with legal review: rights under local law such as GDPR or CCPA, the legal basis for processing, and how to make a request.]</mark>
      </p>

      <h2>Other people</h2>
      <p>If someone else can be heard or seen in what you share, ask them first.</p>

      <footer>
        <Link href="/terms">Terms</Link>
        <Link href="/settings">Settings</Link>
        <Link href="/talk">Open Sennie</Link>
      </footer>
    </main>
  );
}
