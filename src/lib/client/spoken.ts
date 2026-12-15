"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/lib/client/session";
import { lines } from "@/lib/client/use-talk";
import { Speaker, wakeAudio } from "@/lib/client/voice";
import type { SayRequest, Turn } from "@/lib/types";

/** The sound of the last few replies, in memory only, so that hearing one again is not made and paid for again. */
const MOST = 12;
const spoken = new Map<string, ArrayBuffer[]>();

export function remember(turnId: string, pieces: (ArrayBuffer | null)[]) {
  if (pieces.length === 0 || pieces.includes(null)) return; // A part is missing, so it is made whole when asked for.
  spoken.delete(turnId);
  spoken.set(turnId, pieces as ArrayBuffer[]);
  for (const oldest of spoken.keys()) if (spoken.size > MOST) spoken.delete(oldest);
}
export const forgetSpoken = (turnIds?: string[]) => (turnIds ? turnIds.forEach((id) => spoken.delete(id)) : spoken.clear());

export type Saying = { turnId: string; stage: "getting" | "speaking" | "limit" | "failed" };

/** Reads one reply out because they asked. */
export function useSay(hidden: boolean) {
  const [saying, setSaying] = useState<Saying | null>(null);
  const now = useRef<{ stop: () => void } | null>(null);

  const stop = useCallback(() => now.current?.stop(), []);
  useEffect(() => stop, [stop]);

  const say = useCallback(
    async (turn: Turn) => {
      stop();
      const controller = new AbortController();
      const mine = { stop: () => {} };
      now.current = mine;
      const show = (next: Saying | null) => now.current === mine && setSaying(next);
      setSaying({ turnId: turn.id, stage: "getting" });
      const end = (next: Saying | null) => {
        show(next);
        if (now.current === mine) now.current = null;
      };
      let voice: Speaker | null = null;
      mine.stop = () => {
        controller.abort("stopped");
        voice?.stop();
        end(null);
      };
      try {
        const speaker = (voice = new Speaker(await wakeAudio(), () => mine.stop()));
        if (controller.signal.aborted) return;
        let playing: Promise<void> = Promise.resolve();
        const play = (piece: ArrayBuffer) => (playing = speaker.play(piece.slice(0), "", () => show({ turnId: turn.id, stage: "speaking" })));
        const known = spoken.get(turn.id);
        if (known) known.forEach(play);
        else {
          const body: SayRequest = hidden ? { private: { text: turn.reply.slice(0, 4000), careful: turn.danger !== null || turn.crisis } } : {};
          const response = await api(`turns/${turn.id}/say`, { method: "POST", body: JSON.stringify(body), signal: controller.signal });
          if (!response.ok) throw new Error(`say ${response.status}`);
          const pieces: (ArrayBuffer | null)[] = [];
          for await (const event of lines(response)) {
            if (event.type === "voice") {
              const piece = event.audio === null ? null : Uint8Array.from(atob(event.audio), (char) => char.charCodeAt(0)).buffer;
              pieces.push(piece);
              if (piece) void play(piece);
            } else if (event.type === "voice-end") remember(turn.id, pieces);
            else if (event.type === "error") return end({ turnId: turn.id, stage: event.code });
          }
          if (pieces.every((piece) => piece === null)) throw new Error("no sound");
        }
        await playing;
        end(null);
      } catch (error) {
        if (controller.signal.aborted) return;
        console.error("say", error);
        end({ turnId: turn.id, stage: "failed" });
      }
    },
    [hidden, stop],
  );
  return { saying, say, stop };
}
