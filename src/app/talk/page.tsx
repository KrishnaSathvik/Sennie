import { Suspense } from "react";
import { Shell } from "@/components/Shell";
import { TalkApp } from "@/components/TalkApp";

export default function TalkPage() {
  return (
    <Suspense fallback={null}>
      <Shell>
        <TalkApp />
      </Shell>
    </Suspense>
  );
}
