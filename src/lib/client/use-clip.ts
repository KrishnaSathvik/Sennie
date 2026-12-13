"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { read } from "@/lib/client/session";

export type Playing = { key: string; label: string; elapsed: number; failed: boolean };

/** Plays one saved clip at a time. */
export function useClip() {
  const [playing, setPlaying] = useState<Playing | null>(null);
  const audio = useRef<HTMLAudioElement | null>(null);

  const stop = useCallback(() => {
    audio.current?.pause();
    audio.current = null;
    setPlaying(null);
  }, []);

  const toggle = useCallback(
    async (key: string, turnId: string, label: string, startAt = 0) => {
      const same = playing?.key === key;
      stop();
      if (same) return;
      // Made inside the tap so phones allow it to play once the link arrives.
      const element = new Audio();
      audio.current = element;
      const current = () => audio.current === element;
      setPlaying({ key, label, elapsed: startAt, failed: false });
      element.ontimeupdate = () => {
        if (current()) setPlaying({ key, label, elapsed: element.currentTime, failed: false });
      };
      element.onended = () => current() && stop();
      try {
        const clip = await read<{ url: string }>(`clips/${turnId}`);
        if (!current()) return;
        if (!clip) throw new Error("no clip");
        element.src = clip.url;
        if (startAt > 0) element.addEventListener("loadedmetadata", () => (element.currentTime = startAt), { once: true });
        await element.play();
      } catch {
        if (current()) setPlaying({ key, label, elapsed: 0, failed: true });
      }
    },
    [playing?.key, stop],
  );

  useEffect(() => () => audio.current?.pause(), []);

  return { playing, toggle, stop };
}
