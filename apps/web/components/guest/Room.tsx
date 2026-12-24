// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Markdown } from "@/components/chat/Markdown";
import { Mark } from "@/components/Mark";

/**
 * A guest's room (docs/groups.md): every message from the owner, Aetheris, the agents and other guests, each with
 * its sender tag; a composer with an agent picker and attachments. Only guest endpoints (/api/g/*) are used.
 * iOS: full dynamic height, safe areas, a composer that stays above the keyboard, 16 px inputs (no zoom), and on
 * coming back to the foreground the stream reconnects and backfills from the last event seen.
 */

interface Agent { project: string; title: string; state: string }
interface GroupInfo { id: string; name: string; default_agent: string | null; agents: Agent[] }
interface Att { id: string; name?: string; mime?: string }
interface Ev {
  id?: number;
  ts?: number;
  kind?: string;
  thread?: string;
  data?: { role?: string; text?: string; sender_tag?: string; actor?: { type?: string; id?: string; name?: string }; level?: string; attachments?: Att[]; client_id?: string; project?: string; working?: boolean; to?: string };
}

const clock = (ts?: number) => (ts ? new Date(ts * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "");
const tone = (s: string) => String([...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 997, 7) % 6);

function Tag({ e, me }: { e: Ev; me: string }) {
  const a = e.data?.actor?.type ?? (e.data?.role === "assistant" ? "agent" : "guest");
  const name = e.data?.sender_tag ?? (a === "owner" ? "Ari" : a === "aetheris" ? "Aetheris" : "Someone");
  const mine = (a === "guest" || a === "guest_agent") && name === me;
  return (
    <span className="g-tag mono" data-actor={a} data-tone={a === "guest" || a === "guest_agent" ? tone(name) : undefined}>
      {a === "aetheris" ? <Mark size={12} /> : null}
      <span>{mine ? `${name} (you)` : name.replace(/ \(agent\)$/, "")}</span>
      {a === "agent" ? <span className="g-badge">agent</span> : null}
      {a === "guest_agent" ? <span className="g-badge">AI</span> : null}
    </span>
  );
}

export function Room({ group, groups, me }: { group: GroupInfo; groups: { id: string; name: string }[]; me: string }) {
  const [events, setEvents] = useState<Ev[]>([]);
  const [working, setWorking] = useState<Record<string, boolean>>({});
  const [text, setText] = useState("");
  const [to, setTo] = useState<string>("");
  const [files, setFiles] = useState<Att[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [online, setOnline] = useState(true);
  const last = useRef(0);
  const seen = useRef(new Set<number>());
  const scroller = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  const agentTitle = useCallback((p?: string) => group.agents.find((a) => a.project === p)?.title ?? p ?? "", [group.agents]);

  const add = useCallback((list: Ev[]) => {
    const fresh: Ev[] = [];
    for (const e of list) {
      if (e.kind === "working" && e.data?.project) {
        setWorking((w) => ({ ...w, [e.data!.project!]: !!e.data!.working }));
        continue;
      }
      if (e.kind !== "message" && e.kind !== "notice") continue;
      if (e.id != null) {
        if (seen.current.has(e.id)) continue;
        seen.current.add(e.id);
        last.current = Math.max(last.current, e.id);
      }
      fresh.push(e);
    }
    if (!fresh.length) return;
    setEvents((old) => {
      // the echo of a pending message replaces it
      const ids = new Set(fresh.map((e) => e.data?.client_id).filter(Boolean));
      return [...old.filter((o) => !(o.id == null && o.data?.client_id && ids.has(o.data.client_id))), ...fresh].sort((a, b) => (a.id ?? 1e15) - (b.id ?? 1e15));
    });
  }, []);

  const backfill = useCallback(async () => {
    const q = last.current ? `after=${last.current}&limit=500` : "limit=200";
    const r = await fetch(`/api/g/groups/${group.id}/events?${q}`, { cache: "no-store" }).catch(() => null);
    if (r?.status === 401) return location.assign("/g/login");
    if (r?.ok) add(((await r.json()) as { events: Ev[] }).events);
  }, [group.id, add]);

  // The stream; reopened (with a backfill) when the page shows again: iOS kills it in the background.
  useEffect(() => {
    let es: EventSource | null = null;
    let closed = false;
    const open = async () => {
      es?.close();
      await backfill();
      if (closed) return;
      es = new EventSource(`/api/g/stream${last.current ? `?after=${last.current}` : ""}`);
      es.onopen = () => setOnline(true);
      es.onerror = () => {
        setOnline(false);
        // closed by the server (signed out, removed from the room): check who we are
        void fetch("/api/g/me", { cache: "no-store" }).then((r) => {
          if (r.status === 401) location.assign("/g/login");
        });
      };
      const on = (m: MessageEvent) => {
        try {
          const e = JSON.parse(m.data) as Ev;
          if (e.thread === `group:${group.id}`) add([e]);
        } catch {
          /* not an event */
        }
      };
      for (const k of ["message", "notice", "working"]) es.addEventListener(k, on as EventListener);
      es.addEventListener("reset", () => void backfill());
    };
    void open();
    const vis = () => {
      if (document.visibilityState === "visible") void open();
    };
    document.addEventListener("visibilitychange", vis);
    return () => {
      closed = true;
      es?.close();
      document.removeEventListener("visibilitychange", vis);
    };
  }, [group.id, add, backfill]);

  // Keep to the bottom while new messages come, unless the guest scrolled up.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && atBottom.current) el.scrollTop = el.scrollHeight;
  }, [events, working]);

  // iOS: keep the composer above the on-screen keyboard.
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const fit = () => document.documentElement.style.setProperty("--g-kb", `${Math.max(0, window.innerHeight - vv.height - vv.offsetTop)}px`);
    vv.addEventListener("resize", fit);
    vv.addEventListener("scroll", fit);
    return () => (vv.removeEventListener("resize", fit), vv.removeEventListener("scroll", fit));
  }, []);

  async function attach(list: FileList | null) {
    if (!list) return;
    setErr("");
    for (const f of [...list].slice(0, 10 - files.length)) {
      const r = await fetch(`/api/g/uploads?group=${group.id}`, { method: "POST", headers: { "content-type": f.type || "application/octet-stream", "x-filename": f.name }, body: f }).catch(() => null);
      const d = r ? ((await r.json().catch(() => ({}))) as { id?: string; error?: string; attachment?: Att }) : { error: "Can't reach the server." };
      const id = d.attachment?.id ?? d.id;
      if (!r?.ok || !id) {
        setErr(d.error ?? "The upload didn't work.");
        continue;
      }
      setFiles((x) => [...x, { id, name: f.name, mime: f.type }]);
    }
  }

  async function send(e?: React.FormEvent) {
    e?.preventDefault();
    const t = text.trim();
    if (!t && !files.length) return;
    setBusy(true);
    setErr("");
    const client_id = `g-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    setEvents((old) => [...old, { kind: "message", ts: Date.now() / 1000, data: { role: "user", text: t, sender_tag: me, actor: { type: "guest" }, client_id, attachments: files } }]);
    const body = { text: t || "(attachment)", client_id, ...(to ? { to } : {}), ...(files.length ? { attachments: files.map((f) => f.id) } : {}) };
    const r = await fetch(`/api/g/groups/${group.id}/messages`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    setBusy(false);
    if (r?.status === 401) return location.assign("/g/login");
    if (!r?.ok) {
      const d = r ? ((await r.json().catch(() => ({}))) as { error?: string }) : {};
      setErr(d.error ?? "Not sent. Check your connection and try again.");
      setEvents((old) => old.filter((o) => o.data?.client_id !== client_id));
      return;
    }
    setText("");
    setFiles([]);
  }

  const busyAgents = group.agents.filter((a) => working[a.project] ?? a.state === "working");
  const target = to === "room" ? "No agent (a note to the room)" : to === "aetheris" ? "Aetheris" : to ? agentTitle(to) : group.default_agent ? agentTitle(group.default_agent) : "the room";

  return (
    <div className="g-room">
      <header className="g-bar">
        <div className="g-bar__title">
          <p className="eyebrow">Room</p>
          {groups.length > 1 ? (
            <select className="g-switch" aria-label="Room" value={group.id} onChange={(e) => location.assign(`/g/${e.target.value}`)}>
              {groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
            </select>
          ) : <h1 className="g-bar__name mono">{group.name}</h1>}
        </div>
        <span className="g-conn" data-online={online || undefined} aria-label={online ? "Connected" : "Reconnecting"} />
        <a className="btn btn-secondary g-bar__btn" href="/g/account">Account</a>
      </header>
      <div className="g-scroll" ref={scroller} onScroll={(e) => {
        const el = e.currentTarget;
        atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
      }}>
        <p className="g-intro">Agents here: {group.agents.map((a) => a.title).join(", ") || "none yet"}. Messages go to {group.default_agent ? agentTitle(group.default_agent) : "the agent you pick"}; start with an agent&apos;s name or pick one below. Ari sees everything in this room.</p>
        {events.map((e, i) => e.kind === "notice" ? (
          <p key={e.id ?? `n${i}`} className="g-notice" data-level={e.data?.level}>{e.data?.text}</p>
        ) : (
          <article key={e.id ?? `p${i}`} className="g-msg" data-actor={e.data?.actor?.type ?? "agent"} data-tone={e.data?.actor?.type === "guest" || e.data?.actor?.type === "guest_agent" ? tone(e.data?.sender_tag ?? "") : undefined} data-pending={e.id == null || undefined}>
            <div className="g-msg__head"><Tag e={e} me={me} /><span className="g-msg__time">{e.id == null ? "sending…" : clock(e.ts)}</span>{e.data?.to && e.data.to !== "room" && e.data?.role === "user" ? <span className="g-msg__to">→ {e.data.to === "aetheris" ? "Aetheris" : agentTitle(e.data.to)}</span> : null}</div>
            {e.data?.role === "assistant" ? <Markdown text={e.data?.text ?? ""} /> : <div className="g-msg__body">{e.data?.text}</div>}
            {e.data?.attachments?.length ? (
              <div className="g-atts">{e.data.attachments.map((a) => (
                a.mime?.startsWith("image/") && e.id != null
                  ? <a key={a.id} href={`/api/g/groups/${group.id}/files/${a.id}`} target="_blank" rel="noreferrer"><img className="g-img" src={`/api/g/groups/${group.id}/files/${a.id}`} alt={a.name ?? "image"} /></a>
                  : <a key={a.id} className="g-file" href={`/api/g/groups/${group.id}/files/${a.id}`} download={a.name}>{a.name ?? a.id}</a>
              ))}</div>
            ) : null}
          </article>
        ))}
        {busyAgents.map((a) => <p key={a.project} className="g-working">{a.title} is working…</p>)}
      </div>
      <form className="g-composer" onSubmit={send}>
        {err ? <p className="err" role="alert">{err}</p> : null}
        {files.length ? <div className="g-atts">{files.map((f) => <span key={f.id} className="g-file">{f.name}<button type="button" aria-label={`Remove ${f.name}`} onClick={() => setFiles(files.filter((x) => x.id !== f.id))}>×</button></span>)}</div> : null}
        <div className="g-composer__row">
          <label className="g-pick">
            <span className="sr-only">Send to</span>
            <select value={to} onChange={(e) => setTo(e.target.value)} aria-label="Send to">
              <option value="">{group.default_agent ? `${agentTitle(group.default_agent)} (default)` : "Default"}</option>
              {group.agents.filter((a) => a.project !== group.default_agent).map((a) => <option key={a.project} value={a.project}>{a.title}</option>)}
              <option value="aetheris">Aetheris</option>
              <option value="room">Note (no agent)</option>
            </select>
          </label>
          <label className="btn btn-secondary g-attach">
            <span aria-hidden>+</span><span className="sr-only">Attach a file</span>
            <input type="file" multiple accept="image/*,application/pdf,text/plain,text/markdown,text/csv,application/json" hidden onChange={(e) => void attach(e.target.files)} />
          </label>
        </div>
        <div className="g-composer__row">
          <textarea className="g-input" rows={2} placeholder={`Message ${target}`} aria-label="Message" value={text} onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !("ontouchstart" in window)) { e.preventDefault(); void send(); } }} />
          <button className="btn btn-primary g-send" disabled={busy || (!text.trim() && !files.length)}>Send</button>
        </div>
      </form>
    </div>
  );
}
