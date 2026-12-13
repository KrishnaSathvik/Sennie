import Link from "next/link";
import { Ring } from "@/components/Ring";

export default function LandingPage() {
  return (
    <main className="landing">
      <p className="name">Lilt</p>
      <h1>A companion for whatever life brings.</h1>
      <p className="lead">Talk, play something, or show what you are making.</p>
      <div className="space">
        <Ring mode="landing" />
      </div>
      <Link className="btn" href="/talk">
        Start talking
      </Link>
      <footer>
        <Link href="/privacy">Privacy</Link>
        <Link href="/terms">Terms</Link>
      </footer>
    </main>
  );
}
