import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ActivityPage } from "@/components/ActivityPage";
import { Page } from "@/components/Page";
import { ACTIVITY_LABELS, isActivityKind } from "@/lib/activities";

type Props = { params: Promise<{ kind: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { kind } = await params;
  return { title: isActivityKind(kind) ? `${ACTIVITY_LABELS[kind]}, Sennie` : "Sennie" };
}

export default async function KindPage({ params }: Props) {
  const { kind } = await params;
  if (!isActivityKind(kind)) notFound();
  return (
    <Page>
      <ActivityPage kind={kind} />
    </Page>
  );
}
