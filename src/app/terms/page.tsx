import type { Metadata } from "next";
import { LegalPage } from "@/components/Legal";

export const metadata: Metadata = { title: "Terms of use, Sennie" };

export default function TermsPage() {
  return <LegalPage id="terms" />;
}
