// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ThreadInfo, useAetheris } from "@/components/chat/useAetheris";
import { openLiveStream, type LiveStream } from "@/lib/live-stream";
import { byTime, eventsUrl, guestThreads, targetNamer, threadKey, type GuestAgent } from "@/lib/guest-threads";
import { addPending, apply, emptyThread, labelTargets, markFailed, type AeEvent, type Attachment, type ThreadState } from "@/lib/timeline";

/**
 * The guest's side of the app's connection (docs/guests.md), with the same shape as the owner's useAetheris, so the
 * owner's workspace (DesktopApp and its panes) runs unchanged for a guest. Threads are the guest's agents, each that
 * agent's own thread (thread id = the agent key, backend thread project:<agent>, seen through the orchestrator's guest
 * view; lib/guest-threads.ts); everything goes through the guest routes (/api/g/*). Each thread loads its newest
 * page, then older pages as the guest scrolls up (loadOlder) until the backend has no more.
 * Owner-only actions (controls, usage, answering questions, search) do nothing.
 */
export type { GuestAgent };
type Ev = AeEvent & { data: Record<string, unknown>; agent?: string };
type App = ReturnType<typeof useAetheris>;
/** `to`/`toName`: a note to people (their addresses, comma-separated, and names), not the agent. */
type Pending = { text: string; clientId: string; attachments: Attachment[]; failed?: boolean; to?: string; toName?: string };
/**
 * The guest's send: like the owner's, but `to` may be people's addresses in that thread ("sam" or "sam,sam-claude")
 * for a note to them, not the agent ("worker"/"aetheris"/undefined: the agent). `toName`: how the pending note is tagged.
 */
export type GuestSend = (id: string, text: string, to?: string, attachments?: Attachment[], toName?: string) => Promise<{ ok: boolean; status: number; data: Record<string, unknown> }>;
/** People's addresses from a send's `to`, or undefined for the agent. */
export const peopleTo = (to: string | undefined) => (to && to !== "worker" && to !== "aetheris" ? to : undefined);
/** Older history, per thread: whether the backend has more, and whether a page is on its way. */
type Paging = { more: boolean; loading: boolean };

const NOPE = async () => ({ ok: false, status: 403, data: { error: "not available to guests" } as Record<string, unknown> });
/** The orchestrator's page size cap (groups.page). */
const PAGE = 500;

export function useGuestAetheris(agents: GuestAgent[]): App {
  const [events, setEvents] = useState<Record<string, Ev[]>>({});
  const [working, setWorking] = useState<Record<string, boolean>>({});
  const [pending, setPending] = useState<Record<string, Pending[]>>({});
  const [paging, setPaging] = useState<Record<string, Paging>>({});
  const [connected, setConnected] = useState(false);
  const last = useRef(0);
  const seen = useRef(new Set<number>());
  const listeners = useRef(new Set<(e: AeEvent) => void>());
  /** Threads whose newest page has loaded; the lowest event id of each (the `before` cursor for older pages). */
  const loaded = useRef(new Set<string>());
  const oldest = useRef<Record<string, number>>({});
  const pages = useRef<Record<string, Paging>>({});

  const setPage = useCallback((id: string, p: Partial<Paging>) => {
    pages.current = { ...pages.current, [id]: { ...(pages.current[id] ?? { more: false, loading: false }), ...p } };
    setPaging(pages.current);
  }, []);

  /** Adds events (deduped by id). `quiet`: an older page, history only (no listener hears it as new). */
  const add = useCallback((list: Ev[], quiet = false) => {
    const fresh: Ev[] = [];
    for (const e of list) {
      if (!quiet) for (const l of listeners.current) l(e);
      if (e.kind === "working") {
        const d = e.data as { project?: string; working?: boolean };
        const p = d.project ?? e.agent ?? threadKey(e.thread);
        if (p) setWorking((w) => ({ ...w, [p]: !!d.working }));
        continue;
      }
      if (e.id != null) {
        const k = threadKey(e.thread);
        if (k && (oldest.current[k] == null || e.id < oldest.current[k])) oldest.current[k] = e.id;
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
        const k = threadKey(e.thread);   // the agent
        if (k) out[k] = [...(out[k] ?? []), e];
      }
      return out;
    });
  }, []);

  const page = useCallback(async (id: string, q: string) => {
    const r = await fetch(`${eventsUrl(id)}?${q}`, { cache: "no-store" }).catch(() => null);
    if (r?.status === 401) location.assign("/g/login");
    return r?.ok ? ((await r.json().catch(() => null)) as { events: Ev[]; more?: boolean } | null) : null;
  }, []);

  const keys = useMemo(() => agents.map((a) => a.project), [agents]);
  const backfill = useCallback(async () => {
    const since = last.current;
    await Promise.all(keys.map(async (id) => {
      if (!loaded.current.has(id)) {
        // first load: the newest page; whether there is older history comes with it
        const r = await page(id, `limit=${PAGE}`);
        if (!r) return;
        loaded.current.add(id);
        add(r.events ?? []);
        setPage(id, { more: !!r.more && !!r.events?.length });
        return;
      }
      // back from the background: everything newer, page by page while the backend has more
      let after = since;
      for (let n = 0; n < 50; n++) {
        const r = await page(id, `after=${after}&limit=${PAGE}`);
        if (!r) return;
        add(r.events ?? []);
        const top = Math.max(after, ...(r.events ?? []).map((e) => e.id ?? 0));
        if (!r.more || top <= after) return;
        after = top;
      }
    }));
  }, [keys, add, page, setPage]);

  /** The page before the oldest event this thread has: scrolling up, until the backend has no more. */
  const loadOlder = useCallback(async (id: string) => {
    const p = pages.current[id];
    const before = oldest.current[id];
    if (!p?.more || p.loading || before == null) return;
    setPage(id, { loading: true });
    const r = await page(id, `before=${before}&limit=${PAGE}`);
    if (!r) return setPage(id, { loading: false });
    add(r.events ?? [], true);
    setPage(id, { loading: false, more: !!r.more && !!r.events?.length });
  }, [add, page, setPage]);

  /** Loads a thread back far enough to hold event `eventId`, at most `max` pages. */
  const loadUntil = useCallback(async (id: string, eventId: number, max = 25) => {
    for (let n = 0; n < max; n++) {
      const before = oldest.current[id];
      if (!pages.current[id]?.more || before == null || before <= eventId) return;
      await loadOlder(id);
      if (oldest.current[id] === before) return;   // nothing came (offline): stop rather than spin
    }
  }, [loadOlder]);

  // The live stream, kept open by openLiveStream (a bare EventSource gave up for good on a 502 while the web server
  // restarted, and the page stayed offline until a refresh): reopened from the newest event with backoff, or when it
  // stalls; each reopen and each return to the page backfills what may have been missed (iOS ends it in the background).
  useEffect(() => {
    let stream: LiveStream | null = null;
    let closed = false;
    const on = (m: MessageEvent) => {
      if (m.type === "reset") return void backfill();
      try {
        add([JSON.parse(m.data) as Ev]);
      } catch {
        /* not an event */
      }
    };
    const vis = () => {
      if (document.visibilityState !== "visible") return;
      void backfill();
      stream?.check();
    };
    const online = () => stream?.reconnect();
    // Offline: say so at once (a silent link otherwise reads "live" until the 40 s stall check)
    const offline = () => stream?.offline();
    void (async () => {
      await backfill();
      if (closed) return;
      stream = openLiveStream({
        url: (from) => {
          const after = Math.max(from, last.current);
          return `/api/g/stream?ping=1${after ? `&after=${after}` : ""}`;
        },
        kinds: ["message", "notice", "working", "reset"],
        since: last.current,
        onEvent: on,
        onState: (live) => {
          setConnected(live);
          if (!live) void fetch("/api/g/me", { cache: "no-store" }).then((r) => r.status === 401 && location.assign("/g/login")).catch(() => {});
        },
        onReopen: () => void backfill(),
      });
    })();
    document.addEventListener("visibilitychange", vis);
    window.addEventListener("online", online);
      window.addEventListener("offline", offline);
    return () => {
      closed = true;
      stream?.close();
      document.removeEventListener("visibilitychange", vis);
      window.removeEventListener("online", online);
      window.removeEventListener("offline", offline);
    };
  }, [add, backfill]);

  const list = useMemo(() => guestThreads(agents, events, working), [agents, events, working]);
  const threads = useMemo((): ThreadInfo[] => list.map((t): ThreadInfo => ({
    id: t.id, kind: "agent", title: t.title, paused: false, pending_questions: 0, history: t.history,
    worker: t.busy ? { id: t.id, kind: "agent", state: "running", turns: 0, steps: 0, activity: "", task: "" } : null,
    last: t.last, ...(t.folder ? { folder: t.folder } : {}),
  })), [list]);

  const states = useMemo(() => {
    const out: Record<string, ThreadState> = {};
    for (const t of list) {
      const id = t.id;
      let s = emptyThread();
      for (const e of byTime(events[id] ?? [])) {
        if (e.kind !== "message" && e.kind !== "notice") continue;
        const d = { ...e.data };
        if (Array.isArray(d.attachments)) d.attachments = (d.attachments as Attachment[]).map((x) => ({ ...x, url: `/api/g/files/${x.id}` }));
        s = apply(s, { ...e, data: d });
      }
      s.more = !!paging[id]?.more;
      s.loadingOlder = !!paging[id]?.loading;
      for (const p of pending[id] ?? []) {
        if (s.items.some((i) => i.type === "message" && i.message.clientId === p.clientId)) continue;
        s = addPending(s, p.text, p.clientId, id, p.attachments);
        if (p.to) {
          const m = s.items.at(-1);
          if (m?.type === "message") {
            m.message.to = "people";
            m.message.addresses = p.to.split(",");
            if (p.toName) m.message.toNames = [p.toName];
          }
        }
        if (p.failed) s = markFailed(s, p.clientId);
      }
      labelTargets(s, targetNamer(agents, id));
      out[id] = s;
    }
    return out;
  }, [list, events, pending, paging, agents]);

  const post = useCallback(async (id: string, text: string, clientId: string, attachments: Attachment[], to?: string) => {
    const r = await fetch(`/api/g/agents/${encodeURIComponent(id)}/messages`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: text || "(attachment)", client_id: clientId, ...(to ? { to } : {}), ...(attachments.length ? { attachments: attachments.map((x) => x.id) } : {}) }),
    }).catch(() => null);
    if (r?.status === 401) location.assign("/g/login");
    if (!r?.ok) setPending((p) => ({ ...p, [id]: (p[id] ?? []).map((x) => (x.clientId === clientId ? { ...x, failed: true } : x)) }));
    return { ok: !!r?.ok, status: r?.status ?? 0, data: (r ? await r.json().catch(() => ({})) : {}) as Record<string, unknown> };
  }, []);

  const send = useCallback<GuestSend>(async (id, text, target, attachments = [], toName) => {
    const clientId = `g-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    const to = peopleTo(target);
    setPending((p) => ({ ...p, [id]: [...(p[id] ?? []), { text, clientId, attachments, ...(to ? { to, toName } : {}) }] }));
    return post(id, text, clientId, attachments, to);
  }, [post]);

  const retry = useCallback(async (id: string, clientId: string) => {
    const p = (pending[id] ?? []).find((x) => x.clientId === clientId);
    if (!p) return;
    setPending((all) => ({ ...all, [id]: (all[id] ?? []).map((x) => (x.clientId === clientId ? { ...x, failed: false } : x)) }));
    return post(id, p.text, clientId, p.attachments, p.to);
  }, [pending, post]);

  const resend = useCallback((id: string, key: string) => {
    const it = states[id]?.items.find((x) => x.type === "message" && x.key === key);
    if (it?.type === "message") return send(id, it.message.text, it.message.to === "people" ? it.message.addresses?.join(",") : undefined, it.message.attachments ?? [], it.message.toNames?.join(", "));
  }, [states, send]);

  const subscribe = useCallback((fn: (e: AeEvent) => void) => {
    listeners.current.add(fn);
    return () => void listeners.current.delete(fn);
  }, []);

  const noop = useCallback(async () => {}, []);
  return {
    threads, states, connected, backendDown: false, settings: null, setSettings: () => {},
    ensureLoaded: noop, loadOlder, loadUntil, searchAll: async () => null,
    send, retry, resend, askAetheris: () => Promise.resolve(undefined),
    control: NOPE, usageAction: NOPE, answer: NOPE, subscribe, reloadThreads: async () => threads,
  } as unknown as App;
}
