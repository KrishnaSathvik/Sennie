import type { Metadata } from "next";
import { Page } from "@/components/Page";
import { RecordingApp } from "@/components/RecordingApp";

export const metadata: Metadata = { title: "Recording, Lilt" };

export default async function RecordingPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <Page>
      <RecordingApp key={id} turnId={id} />
    </Page>
  );
}
