import { notFound } from "next/navigation";

const screens = [
  ["Landing", "/"],
  ["Talk, idle", "/talk"],
  ["Listening", "/talk?state=listening"],
  ["Thinking", "/talk?state=thinking"],
  ["Replying", "/talk?state=replying"],
  ["Microphone permission", "/talk?state=permission"],
  ["Microphone off", "/talk?state=denied"],
  ["Save your conversations", "/talk?state=save"],
  ["Daily limit", "/talk?state=limit"],
  ["No connection", "/talk?state=offline"],
  ["Upload failed", "/talk?state=failed"],
  ["Reply took too long", "/talk?state=slow"],
  ["Patterns, week", "/patterns"],
  ["Patterns, month", "/patterns?range=month"],
  ["Settings", "/settings"],
] as const;

export default function ScreensPage() {
  if (process.env.NODE_ENV !== "development") notFound();
  return (
    <main className="column screens">
      <h1>Screens</h1>
      <p>Every screen, for checking the design. Only here while developing.</p>
      <nav>
        {screens.map(([label, href]) => (
          <a key={href} href={href}>
            {label}
          </a>
        ))}
      </nav>
    </main>
  );
}
