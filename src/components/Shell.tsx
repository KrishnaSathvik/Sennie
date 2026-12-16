"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { CloseIcon, LockIcon, LogOutIcon, MenuIcon, NewIcon, PatternsIcon, SettingsIcon, SideIcon } from "@/components/icons";
import { Confirm } from "@/components/Sheet";
import { privateNow } from "@/lib/client/drafts";
import { beforeLeaving, type Question } from "@/lib/client/leaving";
import { logOutAndLeave } from "@/lib/client/log-out";
import { announceChange, auth, CHANGED, read, write } from "@/lib/client/session";
import { onTheme, paintBar } from "@/lib/client/theme";
import { dayLabel } from "@/lib/client/when";
import type { ConversationSummary } from "@/lib/types";

const PAGE = 50;

/** The frame every screen sits in: the side list, the top bar, and the page. Going anywhere from here asks first when something would be lost. */
export function Shell({ middle, onNew, children }: { middle?: React.ReactNode; /** True when the screen starts a new conversation by itself. */ onNew?: () => boolean; children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const hidden = useSearchParams().has("private") && pathname === "/talk";
  const [open, setOpen] = useState(false);
  const [asking, setAsking] = useState<(Question & { go: () => void }) | null>(null);
  /** Only with an email. A guest who logged out could never get back in. */
  const [email, setEmail] = useState<string | null>(null);
  const [leaving, setLeaving] = useState<{ from: string; busy: boolean } | null>(null);
  // The menu has it too, so only a recording offers it up here.
  const offerNew = pathname.startsWith("/recordings");

  // The browser's own bar follows the theme on every screen, also when it is changed in another tab.
  useEffect(() => {
    paintBar();
    return onTheme(() => {});
  }, []);
  useEffect(() => {
    const { data } = auth().onAuthStateChange((_event, session) => setEmail((!session?.user.is_anonymous && session?.user.email) || null));
    return () => data.subscription.unsubscribe();
  }, []);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  function leave(go: () => void) {
    const question = beforeLeaving();
    if (question) return setAsking({ ...question, go });
    setOpen(false);
    go();
  }
  const follow = (event: React.MouseEvent<HTMLAnchorElement>) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey) return; // Another tab takes nothing away from this one.
    const to = event.currentTarget.getAttribute("href")!;
    event.preventDefault();
    leave(() => router.push(to));
  };
  function logOut() {
    setLeaving((now) => now && { ...now, busy: true });
    beforeLeaving()?.onYes?.(); // A call or a recording ends first.
    void logOutAndLeave();
  }
  const fresh = () => leave(() => void (onNew?.() || router.push("/talk")));

  return (
    <div className="app">
      <aside className={open ? "side on" : "side"} id="side" aria-label="Menu">
        <p className="name" aria-label="Sennie">sennie.</p>
        <button className="shut" type="button" aria-label="Close menu" onClick={() => setOpen(false)}>
          <SideIcon />
        </button>
        <button className="go" type="button" onClick={fresh}>
          <NewIcon /> New conversation
        </button>
        <Link className="go" href="/patterns" onClick={follow} aria-current={pathname.startsWith("/patterns") ? "page" : undefined}>
          <PatternsIcon /> Patterns
        </Link>
        {!hidden && privateNow() ? (
          <Link className="go" href="/talk?private" onClick={follow}>
            <LockIcon /> Back to your private conversation
          </Link>
        ) : null}
        <Earlier onOpen={follow} onGone={fresh} />
        <Link className="go last" href="/settings" onClick={follow} aria-current={pathname === "/settings" ? "page" : undefined}>
          <SettingsIcon /> Settings
        </Link>
        {email ? (
          <button className="go" type="button" aria-haspopup="dialog" onClick={() => setLeaving({ from: email, busy: false })}>
            <LogOutIcon /> Log out
          </button>
        ) : null}
      </aside>
      {open ? <div className="scrim" onClick={() => setOpen(false)} /> : null}
      <div className="main" inert={open}>
        <header className="top">
          <button className="talks" type="button" aria-label="Menu" aria-expanded={open} aria-controls="side" onClick={() => setOpen(true)}>
            <MenuIcon /> <span>Menu</span>
          </button>
          {middle}
          {offerNew ? (
            <Link href="/talk">
              <NewIcon /> New conversation
            </Link>
          ) : null}
        </header>
        {children}
      </div>
      {asking ? (
        <Confirm
          {...asking}
          busy={false}
          problem=""
          onYes={() => {
            asking.onYes?.();
            setAsking(null);
            setOpen(false);
            asking.go();
          }}
          onClose={() => setAsking(null)}
        />
      ) : null}
      {leaving ? (
        <Confirm
          title="Log out?"
          text={`Your saved conversations stay in your account. Log back in any time with a code sent to ${leaving.from}. Anything you haven’t sent, and any private conversation, is cleared from this browser.`}
          yes="Log out"
          no="Stay logged in"
          busy={leaving.busy}
          problem=""
          onYes={logOut}
          onClose={() => setLeaving(null)}
        />
      ) : null}
    </div>
  );
}

function Earlier({ onOpen, onGone }: { onOpen: (event: React.MouseEvent<HTMLAnchorElement>) => void; onGone: () => void }) {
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
    <nav className="earlier" aria-label="Earlier conversations">
      <h2>Your conversations</h2>
      {talks?.length || query ? <input type="search" aria-label="Search your conversations" placeholder="Search" value={search} onChange={(event) => setSearch(event.target.value)} /> : null}
      {failed ? <p className="soft small" role="status">Your conversations did not load.</p> : null}
      {talks?.length === 0 ? <p className="soft small">{query ? "Nothing matches that." : "No saved conversations yet."}</p> : null}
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
          title="Delete this conversation?"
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
