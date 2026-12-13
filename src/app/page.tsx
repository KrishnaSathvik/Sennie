import Link from "next/link";
import { VoiceShape } from "@/components/VoiceShape";

export default function LandingPage() {
  return (
    <main className="column landing">
      <h1>Lilt</h1>
      <p className="tagline">The friend who hears how you sound.</p>
      <VoiceShape mode="idle" />
      <Link className="ink-button" href="/talk">
        Try it
      </Link>
    </main>
  );
}
