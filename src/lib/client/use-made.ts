"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import type { Draft } from "@/lib/client/media-file";
import { announceChange, api } from "@/lib/client/session";
import type { Creation, State } from "@/lib/blocks";
import type { MakeRequest, Turn } from "@/lib/types";

/** How the things Lilt makes reach the talk they are in. */
export type Table = {
  /** Nothing of a private talk is stored. */
  hidden: boolean;
  /** Every version of the same thing that is on the screen. */
  versions: (root: string) => Creation[];
  change: (id: string, next: Partial<Creation>) => void;
  /** Sends a recording as a try at a piece. Missing where nothing can be sent. */
  onTry?: (id: string, draft: Draft) => void;
  /** Whether that goes at once, or waits with what they are putting together. */
  sends?: boolean;
};
export const TableContext = createContext<Table>({ hidden: false, versions: () => [], change: () => {} });

const WAIT = 700;

/** Keeps how someone left a thing: on the screen at once, on the server a moment later. */
export function useKept(item: Creation): [State, (next: State, finished?: boolean) => void] {
  const { hidden, change } = useContext(TableContext);
  const waiting = useRef<{ state?: State; finished?: true } | null>(null);
  const timer = useRef(0);
  const { id } = item;

  const flush = useCallback(() => {
    window.clearTimeout(timer.current);
    const body = waiting.current;
    waiting.current = null;
    if (!body) return;
    // Losing a ticked box is not worth interrupting anyone for.
    void api(`creations/${id}`, { method: "PATCH", body: JSON.stringify(body), keepalive: true }).catch((error) => console.error("keep", error));
  }, [id]);

  useEffect(() => {
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, [flush]);

  const latest = useRef(item.state);
  useEffect(() => {
    latest.current = item.state;
  }, [item.state]);
  const keep = useCallback(
    (next: State, finished = false) => {
      const state = { ...latest.current, ...next };
      latest.current = state;
      change(id, { state, used: true, ...(finished ? { finished: true } : {}) });
      if (hidden) return;
      waiting.current = { state, ...(finished || waiting.current?.finished ? { finished: true as const } : {}) };
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(flush, WAIT);
    },
    [change, flush, hidden, id],
  );
  return [item.state, keep];
}

export type Making = "working" | "failed" | "limit";

/** Asks for what a reply promised, once. Leaving the page does not stop it: it is there when they come back. */
export function useMaking(onMade: (turnId: string, made: Creation[]) => void) {
  const [making, setMaking] = useState<Record<string, Making>>({});
  const tell = useRef(onMade);
  useEffect(() => {
    tell.current = onMade;
  });
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => void (alive.current = false);
  }, []);

  const make = useCallback(async (turnId: string, hidden?: MakeRequest["private"]) => {
    const set = (state: Making) => alive.current && setMaking((all) => ({ ...all, [turnId]: state }));
    set("working");
    try {
      for (let tries = 0; tries < 100 && alive.current; tries++) {
        const response = await api(`turns/${turnId}/make`, { method: "POST", body: JSON.stringify({ private: hidden } satisfies MakeRequest) });
        if (response.status === 409) {
          // Another tab, or this one before a reload, is already on it.
          await new Promise((resolve) => window.setTimeout(resolve, 3000));
          continue;
        }
        if (response.status === 429) return void set("limit");
        if (!response.ok) throw new Error(`make ${response.status}`);
        const { made } = (await response.json()) as { made: Creation[] };
        if (alive.current) tell.current(turnId, made);
        if (!hidden) announceChange();
        return;
      }
    } catch (error) {
      console.error("make", error);
      set("failed");
    }
  }, []);
  return { making, make };
}

/** Puts what came back, or what was set differently, into the talk. */
export const withMade = (turns: Turn[], turnId: string, made: Creation[]): Turn[] => turns.map((turn) => (turn.id === turnId ? { ...turn, made, making: null } : turn));
export const withChange = (turns: Turn[], id: string, next: Partial<Creation>): Turn[] =>
  turns.map((turn) => (turn.made.some((item) => item.id === id) ? { ...turn, made: turn.made.map((item) => (item.id === id ? { ...item, ...next } : item)) } : turn));
