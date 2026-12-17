"use client";

import { useContext, useState } from "react";
import { Cards, Checks, QuizView, RecipeView } from "@/components/made/Learn";
import { CustomView } from "@/components/made/Custom";
import { GraphView } from "@/components/made/Graph";
import { MusicView } from "@/components/made/Music";
import { ChartView, DiagramView, FileView, FretsView, MarksView, PictureView, TableView, TimelineView } from "@/components/made/Show";
import { ToneView } from "@/components/made/Tone";
import type { Creation } from "@/lib/blocks";
import { TableContext, type Making } from "@/lib/client/use-made";

/** One thing Sennie made. An older version folds away, so the one to use is easy to find. */
export function Made({ item }: { item: Creation }) {
  const { versions } = useContext(TableContext);
  const [opened, setOpened] = useState(false);
  const old = versions(item.root).some((other) => other.version > item.version);
  if (old && !opened) {
    return (
      <p className="older">
        <span className="soft">{item.block.title} has a newer version below.</span>
        <button className="link" type="button" onClick={() => setOpened(true)}>
          Open this one
        </button>
      </p>
    );
  }
  const { block } = item;
  const about = "about" in block ? block.about : "";
  return (
    <section className="made" id={`made-${item.id}`} aria-label={block.title}>
      <header>
        <h3>{block.title}</h3>
        {about ? <p>{about}</p> : null}
      </header>
      <View item={item} />
      <Note item={item} />
    </section>
  );
}

function View({ item }: { item: Creation }) {
  const { block } = item;
  switch (block.type) {
    case "music": return <MusicView item={item} block={block} />;
    case "tone": return <ToneView item={item} block={block} />;
    case "frets": return <FretsView block={block} />;
    case "graph": return <GraphView item={item} block={block} />;
    case "quiz": return <QuizView item={item} block={block} />;
    case "flashcards": return <Cards item={item} block={block} />;
    case "checklist": return <Checks item={item} list={block.items} />;
    case "recipe": return <RecipeView item={item} block={block} />;
    case "table": return <TableView block={block} />;
    case "chart": return <ChartView block={block} />;
    case "timeline": return <TimelineView block={block} />;
    case "diagram": return <DiagramView block={block} />;
    case "marks": return <MarksView block={block} />;
    case "picture": return <PictureView item={item} block={block} />;
    case "custom": return <CustomView item={item} block={block} />;
    case "file": return <FileView item={item} block={block} />;
  }
}

/** Where it came from, when that could be mistaken. */
function Note({ item: { block } }: { item: Creation }) {
  const text =
    block.type === "music" ? (block.from_recording ? "Worked out from your recording. Some notes may be off." : "Written by Sennie.")
    : block.type === "chart" ? `${block.from ? `From: ${block.from}.` : ""}${block.checked ? "" : " Sennie could not match every number to what it was given, so check them."}`.trim()
    : block.type === "picture" ? "Drawn by AI. It is not a photo of anything real."
    : block.type === "marks" ? "Where Sennie thinks things are. It can be a little off."
    : null;
  return text ? <p className="soft small">{text}</p> : null;
}

/** Holds the place while something is being made, and offers to make it when that did not happen. */
export function Waiting({ state, onMake }: { state?: Making; onMake: () => void }) {
  if (state === "working") {
    return (
      <div className="made waiting" role="status">
        <h3>Making it</h3>
        <p>This can take a minute, and you can keep talking.</p>
        <i aria-hidden="true" />
      </div>
    );
  }
  return (
    <div className="made waiting">
      <p role="status">{state === "limit" ? "Today’s limit is reached, so this was not made. You can make it tomorrow." : state === "failed" ? "Sennie could not make this, so there is nothing here yet." : "This was not made yet."}</p>
      {state === "limit" ? null : (
        <button className="link" type="button" onClick={onMake}>
          {state === "failed" ? "Try again" : "Make it now"}
        </button>
      )}
    </div>
  );
}
