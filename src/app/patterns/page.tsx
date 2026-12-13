import type { Metadata } from "next";
import { PatternsApp } from "@/components/PatternsApp";
import { Page } from "@/components/Page";

export const metadata: Metadata = { title: "Patterns, Lilt" };

export default function PatternsPage() {
  return (
    <Page>
      <PatternsApp />
    </Page>
  );
}
