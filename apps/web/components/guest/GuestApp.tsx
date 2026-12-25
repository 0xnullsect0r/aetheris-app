// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useLayoutEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { ago, ItemView, plain, type ReceiptActions } from "@/components/chat/ChatApp";
import { Composer } from "@/components/chat/Composer";
import { GroupTree } from "@/components/chat/GroupTree";
import { LiveWorkingRow } from "@/components/chat/TurnBlock";
import type { ThreadInfo } from "@/components/chat/useAetheris";
import { DesktopApp } from "@/components/desktop/DesktopApp";
import { ModeContext, type Mode } from "@/components/desktop/mode";
import { chatId, useGuestAetheris, type GuestGroup } from "@/components/guest/useGuestAetheris";
import { BackIcon } from "@/components/icons";
import { Mark } from "@/components/Mark";
import type { Attachment, ThreadState } from "@/lib/timeline";

/**
 * A guest's app (docs/groups.md): the owner's app, filtered to the guest's groups. On a wide screen it is the owner's
 * desktop workspace itself (DesktopApp, run in guest mode); below that the owner's phone layout. The left nav is the
 * same tree (groups, subgroups nested, agents); an agent opens a direct conversation with it. No main chat, projects,
 * memory, settings, usage, controls, tool calls or thinking (the server never sends them).
 */
export type { GuestGroup };

const DESKTOP = "(min-width: 1100px)";
const subscribeDesk = (f: () => void) => {
  const m = matchMedia(DESKTOP);
  m.addEventListener("change", f);
  return () => m.removeEventListener("change", f);
};
const NO_RECEIPTS: ReceiptActions = { retry: () => {}, resend: () => {} };

async function guestUpload(gid: string, file: File): Promise<Attachment> {
  const r = await fetch(`/api/g/uploads?group=${gid}`, { method: "POST", headers: { "content-type": file.type || "application/octet-stream", "x-filename": encodeURIComponent(file.name || "file") }, body: file });
  const d = (await r.json().catch(() => ({}))) as { attachment?: Attachment; id?: string; error?: string };
  const att = d.attachment ?? (d.id ? ({ id: d.id, name: file.name, mime: file.type, size: file.size, width: null, height: null } as Attachment) : null);
  if (!r.ok || !att) throw new Error(d.error || `upload failed (${r.status})`);
  return att;
}

export function GuestApp({ me, groups }: { me: string; groups: GuestGroup[] }) {
  const app = useGuestAetheris(groups);
  const pathname = usePathname();
  const parts = pathname.split("/").filter(Boolean).map((p) => decodeURIComponent(p)); // ["g", gid?, agent?]
  // /g/<gid>: the group's shared room; /g/<gid>/<agent>: a direct conversation with one agent
  const current = parts[1] ? (parts[2] ? chatId(parts[1], parts[2]) : parts[1]) : null;
  const known = current ? app.threads?.find((t) => t.id === current) ?? null : null;
  const curGid = parts[1] ?? groups[0]?.id ?? "";
  // the tree's agents: the group's list plus any agent the guest has a conversation with (lib/guest-threads.ts)
  const tree = useMemo(() => groups.map((g) => ({
    id: g.id, name: g.name, parent_id: g.parent_id,
    agents: app.threads?.find((t) => t.id === g.id)?.group?.agents ?? g.agents.map((a) => a.project),
    // conversations with agents that left the group: listed under it, read-only
    past: app.threads?.find((t) => t.id === g.id)?.group?.past ?? [],
  })), [groups, app.threads]);
  const mode = useMemo((): Mode => ({
    guest: { me, groups: tree, uploader: (f) => guestUpload(curGid, f) },
    href: (id) => `/g/${id.split("/").map(encodeURIComponent).join("/")}`,
    settingsHref: "/g/account",
  }), [me, tree, curGid]);

  const desk = useSyncExternalStore(subscribeDesk, () => matchMedia(DESKTOP).matches, () => false);
  if (desk) {
    const first = app.threads?.find((t) => t.kind === "agent")?.id ?? app.threads?.[0]?.id ?? null;
    return (
      <ModeContext.Provider value={mode}>
        {known || first ? <DesktopApp app={app} current={known ? known.id : first!} /> : (
          <main className="page"><p className="eyebrow">Hi {me}</p><p className="text-paper">You aren&apos;t in any group with agents yet.</p></main>
        )}
      </ModeContext.Provider>
    );
  }

  const row = (gid: string, project: string | null) => {
    const t = app.threads?.find((x) => x.id === (project ? chatId(gid, project) : gid));
    if (!t) return null;
    return (
      <Link className="tlink" href={mode.href(t.id)} aria-current={current === t.id ? "page" : undefined}>
        <span className="tlink__name">{t.title}</span>
        <span className="tlink__time">{t.last ? ago(t.last.ts) : ""}</span>
        {t.worker ? <span className="tlink__status" data-state="running">working…</span> : t.last?.preview ? <span className="tlink__preview">{plain(t.last.preview)}</span> : null}
      </Link>
    );
  };
  return (
    <ModeContext.Provider value={mode}>
      <div className="app" data-view={known ? "thread" : "list"}>
        <nav className="rail" aria-label="Your agents">
          <div className="rail__head">
            <Mark size={22} />
            <span>Aetheris</span>
            <span className="conn ml-auto" data-ok={app.connected} title={app.connected ? "Live" : "Reconnecting"}>{app.connected ? "live" : "offline"}</span>
          </div>
          <div className="rail__list">
            {groups.length ? <p className="eyebrow px-4 pt-4 pb-1">Groups</p> : <p className="eyebrow px-4 py-3">You aren&apos;t in any group yet.</p>}
            <GroupTree groups={tree} room={(g) => row(g.id, null)} empty={<p className="g-tree__empty">no agents yet</p>} agent={(g, p) => row(g.id, p)} />
          </div>
          <div className="rail__foot">
            <Link className="icon-btn" href="/g/account" data-variant="ghost">{me} · Settings</Link>
          </div>
        </nav>
        {known ? (
          <Conversation key={known.id} me={me} info={known} state={app.states[known.id]} gid={parts[1]}
            onSend={(t, atts) => void app.send(known.id, t, undefined, atts)} onOlder={() => void app.loadOlder(known.id)} />
        ) : (
          <section className="main">
            {current ? (
              <div className="empty"><p className="eyebrow">Not found</p><p className="text-paper">That conversation isn&apos;t one of yours.</p></div>
            ) : (
              <div className="empty"><p className="eyebrow">Hi {me}</p><p className="text-paper">Pick an agent on the left to talk to it.</p></div>
            )}
          </section>
        )}
      </div>
    </ModeContext.Provider>
  );
}

function Conversation({ me, info, state, gid, onSend, onOlder }: { me: string; info: ThreadInfo; state: ThreadState | undefined; gid: string; onSend: (text: string, attachments: Attachment[]) => void; onOlder: () => void }) {
  const scroller = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  const prevHeight = useRef(0);
  const items = state?.items ?? [];
  const working = !!info.worker;
  const readOnly = info.kind === "agent" && !!info.archived;
  const sig = `${items.length}:${items.at(-1)?.key ?? ""}:${working}`;
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    if (atBottom.current) el.scrollTop = el.scrollHeight;
    // an older page went in above: keep what the guest was reading where it was
    else if (prevHeight.current && el.scrollHeight > prevHeight.current && el.scrollTop < 200) el.scrollTop += el.scrollHeight - prevHeight.current;
    prevHeight.current = el.scrollHeight;
  }, [sig]);
  // iOS: keep the composer above the on-screen keyboard.
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const fit = () => document.documentElement.style.setProperty("--g-kb", `${Math.max(0, window.innerHeight - vv.height - vv.offsetTop)}px`);
    vv.addEventListener("resize", fit);
    return () => vv.removeEventListener("resize", fit);
  }, []);
  return (
    <section className="main g-main" aria-label={info.title}>
      <header className="bar">
        <Link className="icon-btn back" href="/g" data-variant="ghost" aria-label="All agents"><BackIcon /></Link>
        <div className="min-w-0">
          <p className="bar__title">{info.title}</p>
          <p className="bar__sub">
            {working ? <span className="state" data-state="running">running</span> : null}
            <span>{info.group?.path ?? ""} · {info.kind === "group" ? `shared room · agents: ${info.group?.agents.join(", ") || "none yet"}` : readOnly ? "past conversation" : "agent"}</span>
          </p>
        </div>
      </header>
      <div className="scroll" ref={scroller} onScroll={(e) => {
        const el = e.currentTarget;
        atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        if (el.scrollTop < 120 && state?.more && !state.loadingOlder) onOlder();
      }}>
        <div className="convo">
          {state?.loadingOlder ? <p className="notice" role="status">Loading older messages…</p> : state?.more && items.length ? <p className="notice">Scroll up for older messages</p> : null}
          {!items.length && !working ? (
            <div className="empty">
              <p className="eyebrow">{info.title}</p>
              <p className="text-paper">{info.kind === "group"
                ? "The group's shared room: everyone in the group sees what's written here. Start with an agent's name to address it; otherwise it goes to the group's default agent."
                : "Messages here go straight to this agent. Ari sees this conversation too, and anything that changes code, deploys or costs money waits for his approval."}</p>
            </div>
          ) : null}
          {items.map((it) => (
            <ItemView key={it.key} item={it} showThinking={false} who={info.title} onAnswer={async () => ({ ok: false, data: {} })} act={NO_RECEIPTS} viewer={{ guest: me }} />
          ))}
          {working ? <LiveWorkingRow activity="" label={info.title} /> : null}
        </div>
      </div>
      {readOnly ? <p className="g-readonly" role="note">{info.title} has left {info.group?.path || "this group"}: this past conversation is read-only.</p> : <Composer project={false} dictation={false} draftKey={`guest:${info.id}`} placeholder={`Message ${info.title}`} uploader={(f) => guestUpload(gid, f)}
        onSend={(text, _to, attachments) => {
          atBottom.current = true;
          onSend(text, attachments ?? []);
        }} />}
    </section>
  );
}
