import { Suspense } from "react";
import { PlayerProvider } from "@/lib/client/player";

/** What every signed-in screen needs around it. */
export function Page({ children }: { children: React.ReactNode }) {
  return (
    <Suspense fallback={null}>
      <PlayerProvider>{children}</PlayerProvider>
    </Suspense>
  );
}
