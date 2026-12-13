import { Suspense } from "react";
import { PatternsApp } from "@/components/PatternsApp";
import { Shell } from "@/components/Shell";

export default function PatternsPage() {
  return (
    <Suspense fallback={null}>
      <Shell>
        <PatternsApp />
      </Shell>
    </Suspense>
  );
}
