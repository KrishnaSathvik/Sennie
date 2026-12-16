import { notFound } from "next/navigation";

const screens = [
  ["Landing", "/"],
  ["Talk", "/talk"],
  ["Call, connecting", "/talk?state=connecting"],
  ["Call, listening", "/talk?state=listening"],
  ["Call, looking something up", "/talk?state=thinking"],
  ["Call, replying", "/talk?state=replying"],
  ["Private conversation", "/talk?private"],
  ["Microphone, for a call", "/talk?state=permission"],
  ["Microphone, for recording", "/talk?state=recording"],
  ["Microphone off", "/talk?state=denied"],
  ["Save your conversations", "/talk?state=save"],
  ["Daily limit", "/talk?state=limit"],
  ["No connection", "/talk?state=offline"],
  ["Did not go through", "/talk?state=failed"],
  ["Took too long", "/talk?state=slow"],
  ["Patterns, nothing yet", "/patterns"],
  ["Patterns, example week", "/patterns?example"],
  ["Patterns, example month", "/patterns?period=month&example"],
  ["Patterns, example, all time", "/patterns?period=all&example"],
  ["One activity, example", "/patterns/instrument_practice?example"],
  ["Settings", "/settings"],
  ["Settings, example memory", "/settings?example"],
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
