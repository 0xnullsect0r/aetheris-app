// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ago, ItemView, plain, type ReceiptActions } from "@/components/chat/ChatApp";
import { Composer } from "@/components/chat/Composer";
import { LiveWorkingRow } from "@/components/chat/TurnBlock";
import { BackIcon } from "@/components/icons";
import { Mark } from "@/components/Mark";
import { addPending, apply, emptyThread, markFailed, type AeEvent, type Attachment, type ThreadState } from "@/lib/timeline";

/**
 * A guest's app (docs/groups.md): the owner's chat layout and components, with only what applies to the guest. The
 * left nav is a tree of their groups (a subgroup nested in its parent) with each group's agents; an agent opens a
 * direct conversation with it. Under the hood each conversation is the group's room filtered to that agent, every
 * message sent to that agent: no addressing. No main chat, projects, memory, settings, usage, tool calls or
 * thinking (the server never sends them).
 */

export interface GuestAgent { project: string; title: string; state: string }
export interface GuestGroup { id: string; name: string; parent_id: string | null; agents: GuestAgent[] }
type Ev = AeEvent & { data: Record<string, unknown> };

const key = (gid: string, project: string) => `${gid}/${project}`;
const NO_RECEIPTS: ReceiptActions = { retry: () => {}, resend: () => {} };

/** Does this room event belong to the conversation with `project`? */
function belongs(e: Ev, a: GuestAgent): boolean {
  const d = e.data ?? {};
  if (e.kind === "message") {
    const actor = (d.actor ?? {}) as { type?: string; id?: string };
    if (actor.type === "agent") return actor.id === a.project;
    return d.to === a.project || (Array.isArray(d.to_all) && d.to_all.includes(a.project));
  }
  if (e.kind === "notice") {
    const t = String(d.text ?? "").toLowerCase();
    return d.project === a.project || t.includes(a.project.toLowerCase()) || t.includes(a.title.toLowerCase()) || t.includes("approv");
  }
  return false;
}

export function GuestApp({ me, groups }: { me: string; groups: GuestGroup[] }) {
  const pathname = usePathname();
  const parts = pathname.split("/").filter(Boolean); // ["g", gid?, agent?]
  const gidOf = (s?: string) => (s ? decodeURIComponent(s) : null);
  const curG = gidOf(parts[1]);
  const curA = gidOf(parts[2]);
  const group = groups.find((g) => g.id === curG) ?? null;
  const agent = group?.agents.find((x) => x.project === curA) ?? null;

  const [events, setEvents] = useState<Record<string, Ev[]>>({});
  const [working, setWorking] = useState<Record<string, boolean>>({});
  const [pending, setPending] = useState<Record<string, { text: string; clientId: string; attachments: Attachment[]; failed?: boolean }[]>>({});
  const [connected, setConnected] = useState(false);
  const last = useRef(0);
  const seen = useRef(new Set<number>());

  const add = useCallback((list: Ev[]) => {
    const fresh: Ev[] = [];
    for (const e of list) {
      if (e.kind === "working") {
        const d = e.data as { project?: string; working?: boolean };
        if (d.project) setWorking((w) => ({ ...w, [d.project!]: !!d.working }));
        continue;
      }
      if (e.id != null) {
        if (seen.current.has(e.id)) continue;
        seen.current.add(e.id);
        last.current = Math.max(last.current, e.id);
      }
      fresh.push(e);
    }
    if (!fresh.length) return;
    setEvents((old) => {
      const out = { ...old };
      for (const e of fresh) {
        const gid = e.thread?.startsWith("group:") ? e.thread.slice(6) : null;
        if (gid) out[gid] = [...(out[gid] ?? []), e];
      }
      return out;
    });
  }, []);

  const backfill = useCallback(async () => {
    await Promise.all(groups.map(async (g) => {
      const q = last.current ? `after=${last.current}&limit=500` : "limit=500";
      const r = await fetch(`/api/g/groups/${g.id}/events?${q}`, { cache: "no-store" }).catch(() => null);
      if (r?.status === 401) location.assign("/g/login");
      if (r?.ok) add(((await r.json()) as { events: Ev[] }).events);
    }));
  }, [groups, add]);

  // The live stream; reopened with a backfill when the page shows again (iOS ends it in the background).
  useEffect(() => {
    let es: EventSource | null = null;
    let closed = false;
    const open = async () => {
      es?.close();
      await backfill();
      if (closed) return;
      es = new EventSource(`/api/g/stream${last.current ? `?after=${last.current}` : ""}`);
      es.onopen = () => setConnected(true);
      es.onerror = () => {
        setConnected(false);
        void fetch("/api/g/me", { cache: "no-store" }).then((r) => r.status === 401 && location.assign("/g/login"));
      };
      const on = (m: MessageEvent) => {
        try {
          add([JSON.parse(m.data) as Ev]);
        } catch {
          /* not an event */
        }
      };
      for (const k of ["message", "notice", "working"]) es.addEventListener(k, on as EventListener);
      es.addEventListener("reset", () => void backfill());
    };
    void open();
    const vis = () => document.visibilityState === "visible" && void open();
    document.addEventListener("visibilitychange", vis);
    return () => {
      closed = true;
      es?.close();
      document.removeEventListener("visibilitychange", vis);
    };
  }, [add, backfill]);

  /** A conversation's state, built with the owner's timeline from the room's events for that agent. */
  const threadOf = useCallback((g: GuestGroup, a: GuestAgent): ThreadState => {
    let s = emptyThread();
    for (const e of events[g.id] ?? []) {
      if (!belongs(e, a)) continue;
      const d = { ...e.data };
      if (Array.isArray(d.attachments)) d.attachments = (d.attachments as Attachment[]).map((x) => ({ ...x, url: `/api/g/groups/${g.id}/files/${x.id}` }));
      s = apply(s, { ...e, data: d });
    }
    s.more = false;
    for (const p of pending[key(g.id, a.project)] ?? []) {
      if (s.items.some((i) => i.type === "message" && i.message.clientId === p.clientId)) continue;
      s = addPending(s, p.text, p.clientId, key(g.id, a.project), p.attachments);
      if (p.failed) s = markFailed(s, p.clientId);
    }
    return s;
  }, [events, pending]);

  const lastOf = (g: GuestGroup, a: GuestAgent) => {
    const e = [...(events[g.id] ?? [])].reverse().find((x) => x.kind === "message" && belongs(x, a));
    return e ? { ts: e.ts, preview: String(e.data.text ?? "") } : null;
  };

  async function send(g: GuestGroup, a: GuestAgent, text: string, attachments: Attachment[] = []) {
    const clientId = `g-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    const k = key(g.id, a.project);
    setPending((p) => ({ ...p, [k]: [...(p[k] ?? []), { text, clientId, attachments }] }));
    const r = await fetch(`/api/g/groups/${g.id}/messages`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: text || "(attachment)", to: a.project, client_id: clientId, ...(attachments.length ? { attachments: attachments.map((x) => x.id) } : {}) }),
    }).catch(() => null);
    if (r?.status === 401) return location.assign("/g/login");
    if (!r?.ok) setPending((p) => ({ ...p, [k]: (p[k] ?? []).map((x) => (x.clientId === clientId ? { ...x, failed: true } : x)) }));
  }

  // The tree: top-level groups are those without a parent among the guest's own groups.
  const ids = new Set(groups.map((g) => g.id));
  const children = (pid: string | null) => groups.filter((g) => (pid == null ? !g.parent_id || !ids.has(g.parent_id) : g.parent_id === pid));
  const pathTo = (g: GuestGroup): string[] => {
    const out = [g.name];
    let p = g.parent_id;
    for (let n = 0; p && ids.has(p) && n < 20; n++) {
      const x = groups.find((y) => y.id === p)!;
      out.unshift(x.name);
      p = x.parent_id;
    }
    return out;
  };

  const Node = ({ g, depth }: { g: GuestGroup; depth: number }) => (
    <details className="g-tree" open data-depth={depth}>
      <summary className="eyebrow g-tree__head">
        <span className="activity__chev" aria-hidden>›</span>
        <span>{g.name}</span>
      </summary>
      <div className="g-tree__body">
        {g.agents.map((a) => {
          const l = lastOf(g, a);
          const busy = working[a.project] ?? a.state === "working";
          return (
            <Link key={a.project} className="tlink" href={`/g/${g.id}/${a.project}`} aria-current={curG === g.id && curA === a.project ? "page" : undefined}>
              <span className="tlink__name">{a.title}</span>
              <span className="tlink__time">{l?.ts ? ago(l.ts) : ""}</span>
              {busy ? <span className="tlink__status" data-state="running">working…</span> : l?.preview ? <span className="tlink__preview">{plain(l.preview)}</span> : null}
            </Link>
          );
        })}
        {children(g.id).map((c) => <Node key={c.id} g={c} depth={depth + 1} />)}
        {!g.agents.length && !children(g.id).length ? <p className="tlink__preview px-4 py-2">No agents yet.</p> : null}
      </div>
    </details>
  );

  return (
    <div className="app" data-view={agent ? "thread" : "list"}>
      <nav className="rail" aria-label="Your agents">
        <div className="rail__head">
          <Mark size={22} />
          <span>Aetheris</span>
          <span className="conn ml-auto" data-ok={connected} title={connected ? "Live" : "Reconnecting"}>{connected ? "live" : "offline"}</span>
        </div>
        <div className="rail__list">
          {groups.length ? children(null).map((g) => <Node key={g.id} g={g} depth={0} />) : <p className="eyebrow px-4 py-3">You aren&apos;t in any group yet.</p>}
        </div>
        <div className="rail__foot">
          <Link className="icon-btn" href="/g/account" data-variant="ghost">{me} · Settings</Link>
        </div>
      </nav>
      {group && agent ? (
        <Conversation key={key(group.id, agent.project)} me={me} group={group} agent={agent} path={pathTo(group)} state={threadOf(group, agent)}
          working={working[agent.project] ?? agent.state === "working"} onSend={(t, atts) => void send(group, agent, t, atts)} />
      ) : (
        <section className="main">
          {curG || curA ? (
            <div className="empty"><p className="eyebrow">Not found</p><p className="text-paper">That conversation isn&apos;t one of yours.</p></div>
          ) : (
            <div className="empty"><p className="eyebrow">Hi {me}</p><p className="text-paper">Pick an agent on the left to talk to it.</p></div>
          )}
        </section>
      )}
    </div>
  );
}

function Conversation({ me, group, agent, path, state, working, onSend }: { me: string; group: GuestGroup; agent: GuestAgent; path: string[]; state: ThreadState; working: boolean; onSend: (text: string, attachments: Attachment[]) => void }) {
  const scroller = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  const sig = `${state.items.length}:${state.items.at(-1)?.key ?? ""}:${working}`;
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && atBottom.current) el.scrollTop = el.scrollHeight;
  }, [sig]);
  // iOS: keep the composer above the on-screen keyboard.
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const fit = () => document.documentElement.style.setProperty("--g-kb", `${Math.max(0, window.innerHeight - vv.height - vv.offsetTop)}px`);
    vv.addEventListener("resize", fit);
    return () => vv.removeEventListener("resize", fit);
  }, []);
  const upload = useMemo(() => async (file: File): Promise<Attachment> => {
    const r = await fetch(`/api/g/uploads?group=${group.id}`, { method: "POST", headers: { "content-type": file.type || "application/octet-stream", "x-filename": encodeURIComponent(file.name || "file") }, body: file });
    const d = (await r.json().catch(() => ({}))) as { attachment?: Attachment; id?: string; error?: string };
    const att = d.attachment ?? (d.id ? ({ id: d.id, name: file.name, mime: file.type, size: file.size, width: null, height: null } as Attachment) : null);
    if (!r.ok || !att) throw new Error(d.error || `upload failed (${r.status})`);
    return att;
  }, [group.id]);
  return (
    <section className="main g-main" aria-label={agent.title}>
      <header className="bar">
        <Link className="icon-btn back" href="/g" data-variant="ghost" aria-label="All agents"><BackIcon /></Link>
        <div className="min-w-0">
          <p className="bar__title">{agent.title}</p>
          <p className="bar__sub">
            {working ? <span className="state" data-state="running">running</span> : null}
            <span>{path.join(" › ")} · agent</span>
          </p>
        </div>
      </header>
      <div className="scroll" ref={scroller} onScroll={(e) => {
        const el = e.currentTarget;
        atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
      }}>
        <div className="convo">
          {!state.items.length && !working ? (
            <div className="empty">
              <p className="eyebrow">{agent.title}</p>
              <p className="text-paper">Messages here go straight to this agent. Ari sees this conversation too, and anything that changes code, deploys or costs money waits for his approval.</p>
            </div>
          ) : null}
          {state.items.map((it) => (
            <ItemView key={it.key} item={it} showThinking={false} who={agent.title} onAnswer={async () => ({ ok: false, data: {} })} act={NO_RECEIPTS} viewer={{ guest: me }} />
          ))}
          {working ? <LiveWorkingRow activity="" label={agent.title} /> : null}
        </div>
      </div>
      <Composer project={false} dictation={false} draftKey={`guest:${group.id}/${agent.project}`} placeholder={`Message ${agent.title}`} uploader={upload}
        onSend={(text, _to, attachments) => {
          atBottom.current = true;
          onSend(text, attachments ?? []);
        }} />
    </section>
  );
}
