"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { CloseIcon, MenuIcon, NewIcon, PatternsIcon, SettingsIcon, SideIcon } from "@/components/icons";
import { Confirm } from "@/components/Sheet";
import { ThemeSwitch } from "@/components/ThemeSwitch";
import { announceChange, CHANGED, read, write } from "@/lib/client/session";
import { dayLabel } from "@/lib/client/when";
import type { ConversationSummary } from "@/lib/types";

const PAGE = 50;

/** The frame every screen sits in: the side list, the top bar, and the page. */
export function Shell({ middle, onNew, children }: { middle?: React.ReactNode; onNew?: () => void; children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  // The menu has it too, so only a recording offers it up here.
  const offerNew = pathname.startsWith("/recordings");

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  function fresh() {
    setOpen(false);
    onNew?.();
    router.push("/talk");
  }

  return (
    <div className="app">
      <aside className={open ? "side on" : "side"} id="side" aria-label="Menu">
        <p className="name">Lilt</p>
        <button className="shut" type="button" aria-label="Close menu" onClick={() => setOpen(false)}>
          <SideIcon />
        </button>
        <button className="go" type="button" onClick={fresh}>
          <NewIcon /> New talk
        </button>
        <Link className="go" href="/patterns" onClick={() => setOpen(false)} aria-current={pathname.startsWith("/patterns") ? "page" : undefined}>
          <PatternsIcon /> Patterns
        </Link>
        <Earlier onOpen={() => setOpen(false)} onGone={fresh} />
        <ThemeSwitch />
        <Link className="go last" href="/settings" onClick={() => setOpen(false)} aria-current={pathname === "/settings" ? "page" : undefined}>
          <SettingsIcon /> Settings
        </Link>
      </aside>
      {open ? <div className="scrim" onClick={() => setOpen(false)} /> : null}
      <div className="main" inert={open}>
        <header className="top">
          <button className="talks" type="button" aria-expanded={open} aria-controls="side" onClick={() => setOpen(true)}>
            <MenuIcon /> Menu
          </button>
          {middle}
          {offerNew ? (
            <Link href="/talk">
              <NewIcon /> New talk
            </Link>
          ) : null}
        </header>
        {children}
      </div>
    </div>
  );
}

function Earlier({ onOpen, onGone }: { onOpen: () => void; onGone: () => void }) {
  const pathname = usePathname();
  const openId = useSearchParams().get("id");
  const [search, setSearch] = useState("");
  const [talks, setTalks] = useState<ConversationSummary[] | null>(null);
  const [more, setMore] = useState(false);
  const [failed, setFailed] = useState(false);
  const [removing, setRemoving] = useState<ConversationSummary | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const query = search.trim();

  const fetchPage = useCallback(
    (before?: string) => read<ConversationSummary[]>(`conversations?${new URLSearchParams({ ...(query && { q: query }), ...(before && { before }) })}`),
    [query],
  );

  useEffect(() => {
    let active = true;
    const load = () =>
      fetchPage().then(
        (list) => {
          if (!active) return;
          setTalks(list ?? []);
          setMore(list?.length === PAGE);
          setFailed(false);
        },
        () => active && setFailed(true),
      );
    const timer = window.setTimeout(load, query ? 250 : 0);
    window.addEventListener(CHANGED, load);
    return () => {
      active = false;
      window.clearTimeout(timer);
      window.removeEventListener(CHANGED, load);
    };
  }, [fetchPage, query]);

  async function loadMore() {
    setBusy(true);
    const next = await fetchPage(talks?.at(-1)?.createdAt).catch(() => null);
    setBusy(false);
    if (!next) return setFailed(true);
    setTalks((list) => [...(list ?? []), ...next]);
    setMore(next.length === PAGE);
  }

  async function remove() {
    const talk = removing!;
    setBusy(true);
    setProblem("");
    try {
      await write("DELETE", `conversations/${talk.id}`);
      setRemoving(null);
      announceChange();
      if (pathname === "/talk" && openId === talk.id) onGone();
    } catch {
      setProblem("That did not go through. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <nav className="earlier" aria-label="Earlier talks">
      <h2>Your talks</h2>
      {talks?.length || query ? <input type="search" aria-label="Search your talks" placeholder="Search your talks" value={search} onChange={(event) => setSearch(event.target.value)} /> : null}
      {failed ? <p className="soft small" role="status">Your talks did not load.</p> : null}
      {talks?.length === 0 ? <p className="soft small">{query ? "Nothing matches that." : "Your talks show up here."}</p> : null}
      <ul>
        {talks?.map((talk) => (
          <li key={talk.id}>
            <Link href={`/talk?id=${talk.id}`} aria-current={pathname === "/talk" && openId === talk.id ? "page" : undefined} onClick={onOpen}>
              <span className="title">{talk.title}</span>
              <small>{dayLabel(talk.createdAt)}</small>
            </Link>
            <button className="remove" type="button" aria-label={`Delete ${talk.title}`} onClick={() => setRemoving(talk)}>
              <CloseIcon />
            </button>
          </li>
        ))}
      </ul>
      {more ? (
        <button className="go" type="button" disabled={busy} onClick={() => void loadMore()}>
          Show more
        </button>
      ) : null}
      {removing ? (
        <Confirm
          title="Delete this talk?"
          text={`“${removing.title}” is removed, with its recordings and everything made from them. This can’t be undone.`}
          yes="Delete it"
          no="Keep it"
          busy={busy}
          problem={problem}
          onYes={() => void remove()}
          onClose={() => setRemoving(null)}
        />
      ) : null}
    </nav>
  );
}
