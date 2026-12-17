"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { takeFloor } from "@/lib/client/one-sound";
import { read } from "@/lib/client/session";

type Playing = { mediaId: string; elapsed: number; failed: boolean };

type Player = {
  playing: Playing | null;
  /** Starts, or stops if this is what is playing. Giving a place always goes there. */
  play: (mediaId: string, at?: number) => void;
  stop: () => void;
  /** A video or sound still on this phone plays from here, without asking for a link. */
  keep: (mediaId: string, url: string) => void;
  link: (mediaId: string) => Promise<string>;
  /** Its address if it is still on this phone. */
  here: (mediaId: string) => string | null;
  /** Videos play in their own frame instead of only being heard. */
  attach: (mediaId: string, element: HTMLVideoElement | null) => void;
};

const Context = createContext<Player | null>(null);
export const usePlayer = () => useContext(Context)!;

/** Plays one recording at a time, anywhere on the page. */
export function PlayerProvider({ children }: { children: React.ReactNode }) {
  const [playing, setPlaying] = useState<Playing | null>(null);
  const element = useRef<HTMLMediaElement | null>(null);
  const local = useRef(new Map<string, string>());
  const videos = useRef(new Map<string, HTMLVideoElement>());

  const stop = useCallback(() => {
    const old = element.current;
    element.current = null;
    old?.pause();
    setPlaying(null);
  }, []);

  const link = useCallback(async (mediaId: string) => {
    const here = local.current.get(mediaId);
    if (here) return here;
    const media = await read<{ url: string }>(`media/${mediaId}`);
    if (!media) throw new Error("no media");
    return media.url;
  }, []);

  const play = useCallback(
    async (mediaId: string, at?: number) => {
      const same = playing?.mediaId === mediaId && !playing.failed;
      stop();
      if (same && at === undefined) return;
      if (!takeFloor(stop)) return; // Something is being recorded.
      // Made inside the tap so phones allow it to play once the link arrives.
      const sound = videos.current.get(mediaId) ?? new Audio();
      element.current = sound;
      const current = () => element.current === sound;
      const start = at ?? 0;
      let place = start;
      let opened = false; // A video that was already showing says it is at 0 while it opens again. That is not where it should start.
      setPlaying({ mediaId, elapsed: start, failed: false });
      sound.ontimeupdate = () => {
        if (!current() || !opened) return;
        place = sound.currentTime;
        setPlaying({ mediaId, elapsed: place, failed: false });
      };
      sound.onended = () => current() && stop();
      // Jumping within a video that is playing pauses it first, and word of that pause can arrive late.
      sound.onpause = () => current() && opened && sound.paused && !sound.ended && stop();
      sound.onloadedmetadata = () => {
        if (!current()) return;
        if (place > 0) sound.currentTime = place;
        opened = true;
      };
      const open = async () => {
        opened = false;
        sound.src = await link(mediaId);
        if (!current()) return;
        await sound.play();
      };
      // Links last five minutes, so a long recording may need a second one part way through.
      let renewed = false;
      sound.onerror = () => {
        if (!current() || renewed || place === start) return;
        renewed = true;
        open().catch(() => current() && setPlaying({ mediaId, elapsed: 0, failed: true }));
      };
      try {
        await open();
      } catch {
        if (current() && !renewed) setPlaying({ mediaId, elapsed: 0, failed: true });
      }
    },
    [link, playing, stop],
  );

  const here = useCallback((mediaId: string) => local.current.get(mediaId) ?? null, []);
  const keep = useCallback((mediaId: string, url: string) => void local.current.set(mediaId, url), []);
  const attach = useCallback((mediaId: string, video: HTMLVideoElement | null) => {
    if (video) videos.current.set(mediaId, video);
    else videos.current.delete(mediaId);
  }, []);

  useEffect(
    () => () => {
      element.current?.pause();
      element.current = null;
    },
    [],
  );

  const value = useMemo(() => ({ playing, play: (id: string, at?: number) => void play(id, at), stop, keep, link, here, attach }), [playing, play, stop, keep, link, here, attach]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
