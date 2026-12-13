"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { MenuIcon } from "@/components/icons";
import { CHANGED, read } from "@/lib/client/session";
import { dayLabel, timeLabel } from "@/lib/client/when";
import type { ConversationSummary } from "@/lib/types";

export function Shell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const params = useSearchParams();
  const [open, setOpen] = useState(false);
  const openId = params.get("id");
  const [talks, setTalks] = useState<ConversationSummary[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    const load = () =>
      read<ConversationSummary[]>("conversations").then(
        (list) => {
          if (!active) return;
          setTalks(list ?? []);
          setFailed(false);
        },
        () => active && setFailed(true),
      );
    void load();
    window.addEventListener(CHANGED, load);
    return () => {
      active = false;
      window.removeEventListener(CHANGED, load);
    };
  }, []);

  useEffect(() => {
    setOpen(false);
  }, [pathname, openId]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div className="app-shell">
      <header className="topbar">
        <button
          className="icon-button menu-button"
          type="button"
          aria-label="Open conversations"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
        >
          <MenuIcon />
        </button>
        <Link className="brand" href="/talk">
          Lilt
        </Link>
      </header>
      <div className="app-body">
        {open ? (
          <button className="scrim" type="button" aria-label="Close conversations" onClick={() => setOpen(false)} />
        ) : null}
        <aside className="sidebar" data-open={open ? "true" : "false"}>
          <Link className="nav-item new-talk" href="/talk?id=new">
            New talk
          </Link>
          <p className="side-label">Conversations</p>
          <nav className="convo-list" aria-label="Conversations">
            {failed ? <p className="side-empty">Your conversations did not load.</p> : null}
            {talks?.length === 0 ? (
              <p className="side-empty">Nothing here yet. Your conversations will show up after your first talk.</p>
            ) : null}
            {talks?.map((talk) => {
              const current = pathname === "/talk" && openId === talk.id;
              return (
                <Link
                  key={talk.id}
                  className="nav-item"
                  href={`/talk?id=${talk.id}`}
                  aria-current={current ? "page" : undefined}
                >
                  <span className="nav-title">{talk.title}</span>
                  <span className="nav-meta">
                    {dayLabel(talk.createdAt)} · {timeLabel(talk.createdAt)}
                  </span>
                </Link>
              );
            })}
          </nav>
          <div className="side-foot">
            <Link className="nav-item" href="/patterns" aria-current={pathname.startsWith("/patterns") ? "page" : undefined}>
              Analytics
            </Link>
            <Link className="nav-item" href="/settings" aria-current={pathname.startsWith("/settings") ? "page" : undefined}>
              Settings
            </Link>
          </div>
        </aside>
        <div className="app-main">{children}</div>
      </div>
    </div>
  );
}
