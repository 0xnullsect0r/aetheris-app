// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ThreadInfo, useAetheris } from "@/components/chat/useAetheris";
import { chatId, guestThreads, parseKey, threadKey, type GuestAgent, type GuestGroup } from "@/lib/guest-threads";
import { addPending, apply, emptyThread, markFailed, type AeEvent, type Attachment, type ThreadState } from "@/lib/timeline";

/**
 * The guest's side of the app's connection (docs/groups.md), with the same shape as the owner's useAetheris, so the
 * owner's workspace (DesktopApp and its panes) runs unchanged for a guest. Threads are each group's shared room
 * (`<gid>`, backend thread group:<gid>) and the guest's conversations with each agent (`<gid>/<project>`, backend
 * thread group:<gid>/<project>; lib/guest-threads.ts); everything goes through the guest routes (/api/g/*).
 * Owner-only actions (controls, usage, answering questions, search) do nothing.
 */
export type { GuestAgent, GuestGroup };
export { chatId };
type Ev = AeEvent & { data: Record<string, unknown> };
type App = ReturnType<typeof useAetheris>;
type Pending = { text: string; clientId: string; attachments: Attachment[]; failed?: boolean };

const NOPE = async () => ({ ok: false, status: 403, data: { error: "not available to guests" } as Record<string, unknown> });

export function useGuestAetheris(groups: GuestGroup[]): App {
  const [events, setEvents] = useState<Record<string, Ev[]>>({});
  const [working, setWorking] = useState<Record<string, boolean>>({});
  const [pending, setPending] = useState<Record<string, Pending[]>>({});
  const [connected, setConnected] = useState(false);
  const last = useRef(0);
  const seen = useRef(new Set<number>());
  const listeners = useRef(new Set<(e: AeEvent) => void>());

  const add = useCallback((list: Ev[]) => {
    const fresh: Ev[] = [];
    for (const e of list) {
      for (const l of listeners.current) l(e);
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
        const k = threadKey(e.thread);   // <gid> (the room) or <gid>/<project>
        if (k) out[k] = [...(out[k] ?? []), e];
      }
      return out;
    });
  }, []);

  const backfill = useCallback(async () => {
    const q = last.current ? `after=${last.current}&limit=500` : "limit=500";
    const urls = groups.flatMap((g) => [
      `/api/g/groups/${g.id}/events?${q}`,   // the shared room
      ...g.agents.map((a) => `/api/g/groups/${g.id}/agents/${encodeURIComponent(a.project)}/events?${q}`),
    ]);
    await Promise.all(urls.map(async (u) => {
      const r = await fetch(u, { cache: "no-store" }).catch(() => null);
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

  const list = useMemo(() => guestThreads(groups, events, working), [groups, events, working]);
  const threads = useMemo((): ThreadInfo[] => list.map((t): ThreadInfo => ({
    id: t.id, kind: t.kind, title: t.title, paused: false, pending_questions: 0,
    worker: t.busy ? { id: t.project ?? t.gid, kind: "agent", state: "running", turns: 0, steps: 0, activity: "", task: "" } : null,
    last: t.last,
    group: { agents: t.agents, default_agent: groups.find((g) => g.id === t.gid)?.default_agent ?? null, members: [], parent_id: groups.find((g) => g.id === t.gid)?.parent_id ?? null, path: t.path },
  })), [list, groups]);

  const states = useMemo(() => {
    const out: Record<string, ThreadState> = {};
    for (const t of list) {
      const id = t.id;
      let s = emptyThread();
      for (const e of events[id] ?? []) {
        if (e.kind !== "message" && e.kind !== "notice") continue;
        const d = { ...e.data };
        if (Array.isArray(d.attachments)) d.attachments = (d.attachments as Attachment[]).map((x) => ({ ...x, url: `/api/g/groups/${t.gid}/files/${x.id}` }));
        s = apply(s, { ...e, data: d });
      }
      s.more = false;
      for (const p of pending[id] ?? []) {
        if (s.items.some((i) => i.type === "message" && i.message.clientId === p.clientId)) continue;
        s = addPending(s, p.text, p.clientId, id, p.attachments);
        if (p.failed) s = markFailed(s, p.clientId);
      }
      out[id] = s;
    }
    return out;
  }, [list, events, pending]);

  const sentTo = useRef(new Map<string, string | undefined>());
  const post = useCallback(async (id: string, text: string, clientId: string, attachments: Attachment[]) => {
    const { gid, project } = parseKey(id);
    // an agent conversation: straight to it; the room: the room's addressing (postToRoom), or Aetheris when chosen
    const url = project ? `/api/g/groups/${gid}/agents/${encodeURIComponent(project)}/messages` : `/api/g/groups/${gid}/messages`;
    const to = project ? undefined : sentTo.current.get(clientId);
    const r = await fetch(url, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: text || "(attachment)", client_id: clientId, ...(to ? { to } : {}), ...(attachments.length ? { attachments: attachments.map((x) => x.id) } : {}) }),
    }).catch(() => null);
    if (r?.status === 401) location.assign("/g/login");
    if (!r?.ok) setPending((p) => ({ ...p, [id]: (p[id] ?? []).map((x) => (x.clientId === clientId ? { ...x, failed: true } : x)) }));
    return { ok: !!r?.ok, status: r?.status ?? 0, data: (r ? await r.json().catch(() => ({})) : {}) as Record<string, unknown> };
  }, []);

  const send = useCallback(async (id: string, text: string, to?: "worker" | "aetheris", attachments: Attachment[] = []) => {
    const clientId = `g-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    if (to === "aetheris") sentTo.current.set(clientId, "aetheris");
    setPending((p) => ({ ...p, [id]: [...(p[id] ?? []), { text, clientId, attachments }] }));
    return post(id, text, clientId, attachments);
  }, [post]);

  const retry = useCallback(async (id: string, clientId: string) => {
    const p = (pending[id] ?? []).find((x) => x.clientId === clientId);
    if (!p) return;
    setPending((all) => ({ ...all, [id]: (all[id] ?? []).map((x) => (x.clientId === clientId ? { ...x, failed: false } : x)) }));
    return post(id, p.text, clientId, p.attachments);
  }, [pending, post]);

  const resend = useCallback((id: string, key: string) => {
    const it = states[id]?.items.find((x) => x.type === "message" && x.key === key);
    if (it?.type === "message") return send(id, it.message.text, undefined, it.message.attachments ?? []);
  }, [states, send]);

  const subscribe = useCallback((fn: (e: AeEvent) => void) => {
    listeners.current.add(fn);
    return () => void listeners.current.delete(fn);
  }, []);

  const noop = useCallback(async () => {}, []);
  return {
    threads, states, connected, backendDown: false, settings: null, setSettings: () => {},
    ensureLoaded: noop, loadOlder: noop, loadUntil: noop, searchAll: async () => null,
    send, retry, resend, askAetheris: () => Promise.resolve(undefined),
    control: NOPE, usageAction: NOPE, answer: NOPE, subscribe, reloadThreads: async () => threads,
  } as unknown as App;
}
