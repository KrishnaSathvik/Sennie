import type { Metadata } from "next";
import { LegalPage } from "@/components/Legal";

export const metadata: Metadata = { title: "Privacy policy, Sennie" };

export default function PrivacyPage() {
  return <LegalPage id="privacy" />;
}
