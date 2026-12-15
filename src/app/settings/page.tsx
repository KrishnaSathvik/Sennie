import type { Metadata } from "next";
import { SettingsApp } from "@/components/SettingsApp";
import { Page } from "@/components/Page";

export const metadata: Metadata = { title: "Settings, Sennie" };

export default function SettingsPage() {
  return (
    <Page>
      <SettingsApp />
    </Page>
  );
}
