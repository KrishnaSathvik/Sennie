"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { Creation, Custom } from "@/lib/blocks";
import { micOpen, onSound } from "@/lib/client/one-sound";
import { currentTheme, type Theme } from "@/lib/client/theme";
import { useKept } from "@/lib/client/use-made";

const MOST_SAVED = 2000;
/** The frame is as tall as its page, within reason. A longer page scrolls inside. */
const [SHORTEST, TALLEST] = [160, 560];

/**
 * Wraps a page Astra wrote. The rules come first, so the page cannot loosen them: no network, no outside files.
 * The frame has no origin of its own, so it cannot reach this app, its storage or anyone's session.
 * A plain page colour close to the card's is dropped, so it does not look like a box inside the card. A very different one stays, because its words were chosen to be read on it.
 */
function sealed(html: string, saved: string, theme: Theme): string {
  const rules = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:; form-action 'none'; base-uri 'none'";
  // As data, not as code: no < can end the script early.
  const start = JSON.stringify(saved).replace(/</g, "\\u003c");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${rules}"><meta name="viewport" content="width=device-width, initial-scale=1"><style>:root{color-scheme:${theme === "auto" ? "light dark" : theme}}body{margin:0;padding:8px 20px;font:17px/1.45 system-ui,sans-serif;color:light-dark(#1c1a14,#f5f5f7)}</style><script>window.lilt=Object.freeze({saved:${start},save:(text)=>parent.postMessage({lilt:"save",text:String(text)},"*"),done:()=>parent.postMessage({lilt:"done"},"*")});(()=>{let hush=false,open=false;const made=[],Real=window.AudioContext||window.webkitAudioContext;if(Real){const resume=Real.prototype.resume;Real.prototype.resume=function(){return hush?Promise.resolve():resume.call(this)};window.AudioContext=window.webkitAudioContext=class extends Real{constructor(...a){super(...a);made.push(this);if(hush)this.suspend()}};addEventListener("pointerdown",()=>{if(!hush||open)return;hush=false;made.forEach(c=>c.state==="suspended"&&c.resume())},true)}const play=HTMLMediaElement.prototype.play;HTMLMediaElement.prototype.play=function(){return open?Promise.reject(new Error("recording")):play.call(this)};addEventListener("message",(e)=>{if(e.source!==parent||!e.data||e.data.lilt!=="quiet")return;open=e.data.open===true;hush=true;made.forEach(c=>c.state==="running"&&c.suspend());document.querySelectorAll("audio,video").forEach(m=>m.pause())})})();addEventListener("DOMContentLoaded",()=>{const pen=document.createElement("canvas").getContext("2d",{willReadFrequently:true}),light=(color)=>{pen.clearRect(0,0,1,1);pen.fillStyle=color;pen.fillRect(0,0,1,1);const[r,g,b,a]=pen.getImageData(0,0,1,1).data;return a<255?null:(0.21*r+0.72*g+0.07*b)/255},probe=document.createElement("i");probe.style.color="Canvas";document.body.append(probe);const under=light(getComputedStyle(probe).color);probe.remove();for(const part of[document.documentElement,document.body]){const{backgroundColor,backgroundImage}=getComputedStyle(part),own=light(backgroundColor);if(backgroundImage==="none"&&own!==null&&under!==null&&Math.abs(own-under)<0.2)part.style.setProperty("background","transparent","important")}});addEventListener("load",()=>{let was=0;const tell=()=>{const tall=Math.ceil(document.body.scrollHeight);if(Math.abs(tall-was)>2)parent.postMessage({lilt:"tall",tall:was=tall},"*")};new ResizeObserver(tell).observe(document.body);tell()})</script></head><body>${html}</body></html>`;
}

/** Opens only on a tap, and closing it really ends it. */
export function CustomView({ item, block }: { item: Creation; block: Custom }) {
  const [state, keep] = useKept(item);
  const [open, setOpen] = useState(false);
  const [tall, setTall] = useState(SHORTEST);
  const frame = useRef<HTMLIFrameElement>(null);
  // What was saved goes in once, at the start. Changing the page would throw away what they are doing.
  const [saved, setSaved] = useState("");
  const [theme, setTheme] = useState<Theme>("auto");
  const page = useMemo(() => sealed(block.html, saved, theme), [block.html, saved, theme]);

  // Its page stays open while they talk, so it is told to be quiet whenever something else sounds or is recorded. A tap inside wakes its sound again.
  useEffect(() => {
    if (!open) return;
    return onSound(() => frame.current?.contentWindow?.postMessage({ lilt: "quiet", open: micOpen() }, "*"));
  }, [open]);

  useEffect(() => {
    if (!open) return;
    let taken = 0;
    const steady = window.setInterval(() => (taken = 0), 1000);
    const hear = (event: MessageEvent) => {
      // Only this frame, only these three messages, and not too many.
      if (event.source !== frame.current?.contentWindow || ++taken > 10) return;
      const said = event.data as { lilt?: unknown; text?: unknown; tall?: unknown } | null;
      if (said?.lilt === "done") keep({}, true);
      else if (said?.lilt === "tall" && typeof said.tall === "number" && said.tall > 0) setTall(Math.min(TALLEST, Math.max(SHORTEST, said.tall)));
      else if (said?.lilt === "save" && typeof said.text === "string" && said.text.length <= MOST_SAVED) keep({ data: said.text });
    };
    window.addEventListener("message", hear);
    return () => {
      window.clearInterval(steady);
      window.removeEventListener("message", hear);
    };
  }, [keep, open]);

  if (!open) {
    return (
      <>
        <button
          className="btn"
          type="button"
          onClick={() => {
            setSaved(state.data ?? "");
            setTheme(currentTheme());
            setOpen(true);
            keep({});
          }}
        >
          Open it
        </button>
        <p className="soft small">Sennie wrote this as a small program. It runs sealed off from your conversations and from the internet.</p>
      </>
    );
  }
  return (
    <>
      <iframe ref={frame} className="sealed" style={{ height: tall }} title={block.title} sandbox="allow-scripts" referrerPolicy="no-referrer" srcDoc={page} />
      <button className="link" type="button" onClick={() => setOpen(false)}>
        Close it
      </button>
    </>
  );
}
