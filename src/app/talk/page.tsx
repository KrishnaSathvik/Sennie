import type { Metadata } from "next";
import { TalkApp } from "@/components/TalkApp";
import { Page } from "@/components/Page";

export const metadata: Metadata = { title: "Talk, Sennie" };

export default function TalkPage() {
  return (
    <Page>
      <TalkApp />
    </Page>
  );
}
