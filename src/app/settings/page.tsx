import { Suspense } from "react";
import { SettingsApp } from "@/components/SettingsApp";
import { Shell } from "@/components/Shell";

export default function SettingsPage() {
  return (
    <Suspense fallback={null}>
      <Shell>
        <SettingsApp />
      </Shell>
    </Suspense>
  );
}
