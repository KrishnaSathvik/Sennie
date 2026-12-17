"use client";

import { useEffect, useRef, useState } from "react";
import { PauseIcon, PlayIcon } from "@/components/icons";
import { usePlayer } from "@/lib/client/player";
import { clock } from "@/lib/client/when";
import type { Media } from "@/lib/types";

/** How loud the recording is over its length. The part already played is orange. Flat until it has been measured. */
export function Bars({ peaks, share, least = 30 }: { peaks: number[]; share: number; least?: number }) {
  const steps = peaks.length > 0 ? peaks : Array<number>(least).fill(0);
  return (
    <div className="bars" aria-hidden="true">
      {steps.map((level, index) => (
        <i key={index} className={index / steps.length < share ? "on" : undefined} style={{ height: `${Math.round(8 + level * 92)}%` }} />
      ))}
    </div>
  );
}

export function PlayButton({ media, name, at }: { media: Pick<Media, "id">; name: string; at?: number }) {
  const { playing, play, stop } = usePlayer();
  const on = playing?.mediaId === media.id && !playing.failed;
  return (
    <button className={on ? "play on" : "play"} type="button" aria-label={on ? "Stop" : `Play ${name}`} onClick={() => (on ? stop() : play(media.id, at))}>
      {on ? <PauseIcon /> : <PlayIcon />}
    </button>
  );
}

/** One recording, video or picture as it sits in a chat. */
export function Clip({ media, name, big }: { media: Media; name: string; big?: boolean }) {
  const { playing } = usePlayer();
  const mine = playing?.mediaId === media.id ? playing : null;
  return (
    <div>
      {media.kind === "audio" ? (
        <div className="print">
          <PlayButton media={media} name={name} />
          <Bars peaks={media.peaks} share={mine ? mine.elapsed / media.seconds : 0} />
          <time>{clock(media.seconds)}</time>
        </div>
      ) : (
        <Frame media={media} name={name} big={big} />
      )}
      {mine?.failed ? <p className="problem small" role="status">That did not play. Tap to try again.</p> : null}
    </div>
  );
}

/** Asks for its link only once it is near the screen. */
function Frame({ media, name, big }: { media: Media; name: string; big?: boolean }) {
  const { playing, link, here, attach } = usePlayer();
  const box = useRef<HTMLDivElement>(null);
  const [url, setUrl] = useState(() => here(media.id)); // At once when it can be, so that nothing jumps when a sent message becomes a saved one.
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    const near = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return;
        near.disconnect();
        // Already playing from a tapped time: loading it again here would put it back to the start.
        const opened = () => box.current?.querySelector("video")?.hasAttribute("src");
        link(media.id).then((found) => active && !opened() && setUrl(found), () => active && !opened() && setFailed(true));
      },
      { rootMargin: "300px" },
    );
    near.observe(box.current!);
    return () => {
      active = false;
      near.disconnect();
    };
  }, [link, media.id]);

  const elapsed = playing?.mediaId === media.id ? playing.elapsed : null;
  return (
    <div className={big ? "frame big" : "frame"} ref={box}>
      {failed ? <p className="small soft" style={{ padding: 16 }}>That did not load.</p> : null}
      {media.kind === "image" ? (
        url && !failed ? <img src={url} alt={name} onError={() => setFailed(true)} /> : null
      ) : (
        <>
          {/* A tenth of a second in, so phones draw a first picture. */}
          <video ref={(element) => attach(media.id, element)} src={url ? `${url}#t=0.1` : undefined} preload="metadata" playsInline aria-label={name} />
          <PlayButton media={media} name={name} />
          <time>{elapsed === null ? clock(media.seconds) : `${clock(elapsed)} of ${clock(media.seconds)}`}</time>
        </>
      )}
    </div>
  );
}
