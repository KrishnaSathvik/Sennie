"use client";

import { useEffect, useRef } from "react";

export type VoiceMode = "idle" | "listening" | "thinking" | "replying";

/** Size follows the live volume while listening and replying. */
export function VoiceShape({ mode, level }: { mode: VoiceMode; level?: React.RefObject<() => number> }) {
  const shape = useRef<HTMLDivElement>(null);
  const live = mode === "listening" || mode === "replying";

  useEffect(() => {
    const element = shape.current;
    if (!element || !level || !live || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let frame = 0;
    const draw = () => {
      element.style.setProperty("--level", level.current().toFixed(3));
      frame = requestAnimationFrame(draw);
    };
    draw();
    return () => {
      cancelAnimationFrame(frame);
      element.style.removeProperty("--level");
    };
  }, [level, live]);

  return (
    <div className="voice" data-state={mode} ref={shape} aria-hidden="true">
      <span className="voice-glow" />
      <span className="voice-sphere">
        <span className="voice-blob voice-blob-a" />
        <span className="voice-blob voice-blob-b" />
        <span className="voice-blob voice-blob-c" />
        <span className="voice-light" />
      </span>
    </div>
  );
}
