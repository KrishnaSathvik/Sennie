import { notFound } from "next/navigation";

const screens = [
  ["Landing", "/"],
  ["Talk", "/talk"],
  ["Listening", "/talk?state=listening"],
  ["Thinking", "/talk?state=thinking"],
  ["Replying", "/talk?state=replying"],
  ["Private talk", "/talk?state=private"],
  ["Microphone permission", "/talk?state=permission"],
  ["Microphone off", "/talk?state=denied"],
  ["Keep this talk", "/talk?state=save"],
  ["Daily limit", "/talk?state=limit"],
  ["No connection", "/talk?state=offline"],
  ["Did not go through", "/talk?state=failed"],
  ["Took too long", "/talk?state=slow"],
  ["Patterns, week", "/patterns"],
  ["Patterns, month", "/patterns?period=month"],
  ["Patterns, year", "/patterns?period=year"],
  ["One activity", "/patterns/instrument_practice"],
  ["Settings", "/settings"],
  ["Privacy", "/privacy"],
  ["Terms", "/terms"],
] as const;

export default function ScreensPage() {
  if (process.env.NODE_ENV !== "development") notFound();
  return (
    <main className="doc">
      <h1>Screens</h1>
      <p className="soft">For checking the design. Only here while developing. Recordings open from a talk or from Patterns.</p>
      <ul className="options" style={{ listStyle: "none" }}>
        {screens.map(([label, href]) => (
          <li key={href} style={{ padding: 0, margin: 0 }}>
            <a href={href}>{label}</a>
          </li>
        ))}
      </ul>
    </main>
  );
}
