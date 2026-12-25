// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { ago, ItemView, plain, type ReceiptActions } from "@/components/chat/ChatApp";
import { Composer } from "@/components/chat/Composer";
import { LiveWorkingRow } from "@/components/chat/TurnBlock";
import type { ThreadInfo } from "@/components/chat/useAetheris";
import { FolderTree } from "@/components/chat/FolderTree";
import { DesktopApp } from "@/components/desktop/DesktopApp";
import { ModeContext, type Mode } from "@/components/desktop/mode";
import { pickedTo, ToPicker } from "@/components/guest/ToPicker";
import { useGuestAetheris, type GuestAgent, type GuestSend } from "@/components/guest/useGuestAetheris";
import { BackIcon } from "@/components/icons";
import { Mark } from "@/components/Mark";
import { groupByFolder, refChain } from "@/lib/folder-tree";
import { connState, recipients, type Recipient } from "@/lib/guest-threads";
import type { Attachment, ThreadState } from "@/lib/timeline";

/**
 * A guest's app (docs/guests.md): the owner's app, filtered to the guest's agents. On a wide screen it is the owner's
 * desktop workspace itself (DesktopApp, run in guest mode); below that the owner's phone layout. The left nav lists
 * their agents (in the owner's sidebar folders that hold them); each opens that agent's own thread (/g/<agent>), as
 * the guest may see it. No main chat, projects, memory, settings, usage, controls, tool calls or thinking (the server
 * never sends them).
 */
export type { GuestAgent };

/** When the orchestrator can't list the guest's agents (lib/guest-view.ts): said plainly above the list. */
export const backendNote = (b: "ok" | "pending" | "down") =>
  b === "pending" ? "Backend update pending: your agents are listed, but their threads load once the orchestrator is updated." : b === "down" ? "The orchestrator can't be reached right now; your agents' threads load when it's back." : null;

const DESKTOP = "(min-width: 1100px)";
const subscribeDesk = (f: () => void) => {
  const m = matchMedia(DESKTOP);
  m.addEventListener("change", f);
  return () => m.removeEventListener("change", f);
};
const NO_RECEIPTS: ReceiptActions = { retry: () => {}, resend: () => {} };

async function guestUpload(file: File): Promise<Attachment> {
  const r = await fetch("/api/g/uploads", { method: "POST", headers: { "content-type": file.type || "application/octet-stream", "x-filename": encodeURIComponent(file.name || "file") }, body: file });
  const d = (await r.json().catch(() => ({}))) as { attachment?: Attachment; id?: string; error?: string };
  const att = d.attachment ?? (d.id ? ({ id: d.id, name: file.name, mime: file.type, size: file.size, width: null, height: null } as Attachment) : null);
  if (!r.ok || !att) throw new Error(d.error || `upload failed (${r.status})`);
  return att;
}

/** `addresses`: the guest's own person address(es) ("to you"); `own`: all their addresses (their AI's too), to write to. */
export function GuestApp({ me, meId, addresses, own, agents, backend = "ok" }: { me: string; meId?: string | number; addresses?: string[]; own?: Recipient[]; agents: GuestAgent[]; backend?: "ok" | "pending" | "down" }) {
  const app = useGuestAetheris(agents);
  const pathname = usePathname();
  const parts = pathname.split("/").filter(Boolean).map((p) => decodeURIComponent(p)); // ["g", agent?]
  const current = parts[1] ?? null;
  const known = current ? app.threads?.find((t) => t.id === current) ?? null : null;
  const notice = backendNote(backend);
  const mode = useMemo((): Mode => ({
    guest: { me, id: meId, addresses, uploader: guestUpload, notice, backend, recipients: (agent) => recipients(agents, agent, own, addresses) },
    href: (id) => `/g/${encodeURIComponent(id)}`,
    settingsHref: "/g/account",
  }), [me, meId, addresses, notice, backend, agents, own]);
  const conn = connState(backend, app.connected);
  const send = app.send as unknown as GuestSend;

  const desk = useSyncExternalStore(subscribeDesk, () => matchMedia(DESKTOP).matches, () => false);
  if (desk) {
    const first = app.threads?.[0]?.id ?? null;
    return (
      <ModeContext.Provider value={mode}>
        {known || first ? <DesktopApp app={app} current={known ? known.id : first!} /> : (
          <main className="page"><p className="eyebrow">Hi {me}</p><p className="text-paper">No agents have been shared with you yet.</p></main>
        )}
      </ModeContext.Provider>
    );
  }

  const tree = groupByFolder(app.threads ?? [], (t) => t.folder);
  const row = (t: ThreadInfo) => (
      <Link key={t.id} className="tlink" href={mode.href(t.id)} aria-current={current === t.id ? "page" : undefined}>
        <span className="tlink__name">{t.title}</span>
        <span className="tlink__time">{t.last ? ago(t.last.ts) : ""}</span>
        {t.worker ? <span className="tlink__status" data-state="running">working…</span> : t.last?.preview ? <span className="tlink__preview">{plain(t.last.preview)}</span> : null}
      </Link>
  );
  return (
    <ModeContext.Provider value={mode}>
      <div className="app" data-view={known ? "thread" : "list"}>
        <nav className="rail" aria-label="Your agents">
          <div className="rail__head">
            <Mark size={22} />
            <span>Aetheris</span>
            <span className="conn ml-auto" data-ok={conn.ok} title={conn.title}>{conn.label}</span>
          </div>
          <div className="rail__list">
            {notice ? <p className="g-pending" role="status">{notice}</p> : null}
            {agents.length ? <p className="eyebrow px-4 pt-4 pb-1">Your agents</p> : <p className="eyebrow px-4 py-3">No agents have been shared with you yet.</p>}
            {/* the owner's sidebar folders holding the guest's agents (docs/guests.md, "Sidebar folders"), then the rest */}
            <FolderTree roots={tree.roots} row={row} itemKey={(t) => t.id} storageKey="aetheris.folders.guest" open={refChain(known?.folder)} />
            {tree.loose.map(row)}
          </div>
          <div className="rail__foot">
            <Link className="icon-btn" href="/g/account" data-variant="ghost">{me} · Settings</Link>
          </div>
        </nav>
        {known ? (
          <Conversation key={known.id} me={me} meId={meId} addresses={addresses} info={known} state={app.states[known.id]} people={mode.guest!.recipients!(known.id)}
            onSend={(t, atts, to, toName) => void send(known.id, t, to, atts, toName)} onOlder={() => void app.loadOlder(known.id)} />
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

function Conversation({ me, meId, addresses, info, state, people, onSend, onOlder }: { me: string; meId?: string | number; addresses?: string[]; info: ThreadInfo; state: ThreadState | undefined; people: Recipient[]; onSend: (text: string, attachments: Attachment[], to?: string, toName?: string) => void; onOlder: () => void }) {
  const [to, setTo] = useState("");   // "": the agent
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
            <span>{readOnly ? "read only" : info.history === "full" ? "agent · its whole conversation" : "agent · your conversation with it"}</span>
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
              <p className="text-paper">Messages here go straight to this agent, in its own thread. Ari sees this conversation too, and anything that changes code, deploys or costs money waits for his approval.</p>
            </div>
          ) : null}
          {items.map((it) => (
            <ItemView key={it.key} item={it} showThinking={false} who={info.title} onAnswer={async () => ({ ok: false, data: {} })} act={NO_RECEIPTS} viewer={{ guest: me, id: meId, addresses }} />
          ))}
          {working ? <LiveWorkingRow activity="" label={info.title} /> : null}
        </div>
      </div>
      {readOnly ? <p className="g-readonly" role="note">You can read this conversation but not write in it.</p> : (
        <div className="g-compose">
          <ToPicker agent={info.title} options={people} value={to} onChange={setTo} />
          <Composer project={false} dictation={false} draftKey={`guest:${info.id}`} placeholder={pickedTo(people, to).name ? `Note to ${pickedTo(people, to).name}` : `Message ${info.title}`} uploader={guestUpload}
            onSend={(text, _to, attachments) => {
              atBottom.current = true;
              const p = pickedTo(people, to);
              onSend(text, attachments ?? [], p.to, p.name);
              setTo("");   // back to the agent: a note to people is one message at a time
            }} />
        </div>
      )}
    </section>
  );
}
