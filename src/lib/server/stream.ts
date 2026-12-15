import "server-only";
import { after } from "next/server";
import { OverLimit } from "@/lib/budget";
import type { CallEvent, TurnEvent } from "@/lib/types";

/** One line of JSON for each thing that happens. The work runs to its end even if the phone hangs up, so a retry finds the turn already saved. */
export function stream(work: (send: (event: TurnEvent) => void) => Promise<void>, onLeft?: () => void): Response {
  return lines<TurnEvent>(
    async (send) => {
      send({ type: "stage", stage: "understanding" });
      await work(send).catch((error) => {
        console.error("turn", String(error));
        send({ type: "error", code: error instanceof OverLimit ? "limit" : "failed" });
      });
    },
    (event) => event.type === "saved" || event.type === "error" || event.type === "cancelled",
    onLeft,
  );
}

/** The same for a live call, in which many messages are saved. It ends when the work does. */
export const callStream = (work: (send: (event: CallEvent) => void) => Promise<void>, onLeft: () => void): Response => lines(work, () => false, onLeft);

function lines<E>(work: (send: (event: E) => void) => Promise<void>, last: (event: E) => boolean, onLeft?: () => void): Response {
  const encoder = new TextEncoder();
  let open = true;
  let task: Promise<void> = Promise.resolve();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const close = () => {
        if (open) controller.close();
        open = false;
      };
      const send = (event: E) => {
        if (!open) return;
        controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
        if (last(event)) close();
      };
      task = work(send).finally(close);
    },
    cancel() {
      open = false;
      onLeft?.();
    },
  });
  after(() => task);
  return new Response(body, {
    headers: { "content-type": "application/x-ndjson", "cache-control": "no-store", "x-accel-buffering": "no" },
  });
}
