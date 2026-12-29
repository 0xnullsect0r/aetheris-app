// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
"use client";

import { messageBody, webSurface } from "@/lib/surface";
import { useCallback, useEffect, useRef, useState } from "react";
import { getJson, postJson } from "@/components/api";
import type { Usage, UsageAction } from "@/lib/usage";
import type { WorkerBackground } from "@/lib/worker-status";
import type { FolderRef } from "@/lib/folder-tree";
import { askText } from "@/lib/receipts";
import { listLags, shareThreads } from "@/lib/thread-list";
import { runFromEvent, withRun, type RunState } from "@/lib/run-state";
import { openLiveStream, type LiveStream } from "@/lib/live-stream";
import { addPending, apply, cloneThread, emptyThread, markFailed, type AeEvent, type Attachment, type ThreadState } from "@/lib/timeline";

export interface WorkerInfo {
  id: string;
  kind: string;
  state: string;
  turns: number;
  steps: number;
  activity: string;
  task: string;
  /** Background shell jobs (state `background`); docs/protocol.md. */
  background?: WorkerBackground | null;
  last_activity?: number | null;
}
export interface ThreadInfo {
  id: string;
  /** "agent": a guest's thread with one of their agents (docs/guests.md). */
  kind: "main" | "project" | "agent";
  /** The owner's project threads: the active guests it is shared with, by name (docs/guests.md). */
  shared_with?: string[];
  /** The sidebar folder it is in (the owner's project threads; a guest's agents): docs/guests.md, "Sidebar folders". */
  folder?: FolderRef;
  /** A guest's agent thread: whether they see the whole conversation or only their own exchanges. */
  history?: "full" | "own";
  title: string;
  project?: string;
  cwd?: string;
  worker: WorkerInfo | null;
  paused: boolean;
  /** The brain's project state; archived = done (docs/protocol.md, "Archived projects"). */
  state?: string;
  archived?: boolean;
  pending_questions: number;
  last: { ts: number; preview: string; event_id: number } | null;
  /** Main thread only: the weekly usage the brain paces (lib/usage.ts). */
  usage?: Usage | null;
  /** Project threads: why it is or isn't running (lib/run-state.ts); absent on older backends. */
  run?: RunState | null;
  /** Project threads: the backend's own status tag {kind, label, detail, tone, alert} (lib/project-status.ts); newer backends. */
  status?: unknown;
  /** Archived projects: "done" or "later" (saved for later, not finished); absent on older backends. */
  archive?: string | null;
}
export interface AppSettings {
  voiceReplies: boolean;
  dictation: boolean;
  showThinking: boolean;
  notifyQuestions: boolean;
}

/** Live events that never come back (deltas) don't move the resume point. */
const LIVE = new Set(["thinking_delta", "text_delta", "threads_changed", "control"]);
/** Events that mean a worker is busy right now. */
const ACTIVITY = new Set(["turn_start", "thinking_delta", "text_delta", "thinking", "tool_call", "tool_result"]);
const LIST_POLL_MS = 20_000;

/**
 * One connection to the instance: the thread list, every thread's state, and the event stream
 * (docs/protocol.md). Threads load their history on first open and page backwards on demand.
 */
export function useAetheris() {
  const [threads, setThreads] = useState<ThreadInfo[] | null>(null);
  // The thread states live in a ref and every event is applied exactly once (never inside a React
  // updater, which may run twice); `version` re-renders whoever reads them.
  const store = useRef<Record<string, ThreadState>>({});
  const [, setVersion] = useState(0);
  const bump = useCallback(() => setVersion((v) => v + 1), []);
  const [connected, setConnected] = useState(false);
  const [backendDown, setBackendDown] = useState(false);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const loaded = useRef(new Set<string>());
  const refetchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const listeners = useRef(new Set<(e: AeEvent) => void>());
  const threadsRef = useRef<ThreadInfo[] | null>(null);
  threadsRef.current = threads;
  const lagRefetchAt = useRef(0);

  const loadThreads = useCallback(async () => {
    const r = await getJson<{ threads: ThreadInfo[] }>("/api/a/threads");
    if (r) {
      // Unchanged threads keep their old objects (and an unchanged list the old array): the frequent re-reads below
      // then re-render nothing.
      setThreads((cur) => shareThreads(cur, r.threads));
      setBackendDown(false);
    } else setBackendDown(true);
    return r?.threads ?? null;
  }, []);

  // Worker states and the usage reading can change without a threads_changed (Ari saw agents listed as "new" or
  // "suspended" that were working, 2026-12-25): re-read the list every 20 s while the tab shows, and at once when it
  // shows again. Unchanged lists cost no render (shareThreads).
  useEffect(() => {
    const every = setInterval(() => void (!document.hidden && loadThreads()), LIST_POLL_MS);
    const shown = () => void (!document.hidden && loadThreads());
    document.addEventListener("visibilitychange", shown);
    return () => (clearInterval(every), document.removeEventListener("visibilitychange", shown));
  }, [loadThreads]);

  const refetchSoon = useCallback(() => {
    if (refetchTimer.current) return;
    refetchTimer.current = setTimeout(() => {
      refetchTimer.current = null;
      void loadThreads();
    }, 800);
  }, [loadThreads]);

  const thread = (id: string) => (store.current[id] ??= emptyThread());
  const applyEvents = useCallback((events: AeEvent[]) => {
    for (const e of events) store.current[e.thread] = cloneThread(apply(thread(e.thread), e));
    bump();
  }, [bump]);

  // The stream: resume from the newest event any thread reported, so nothing between the
  // thread list and the connection is lost. openLiveStream reopens it from the last event id whenever it drops or
  // stalls (a bare EventSource gave up for good on a 502 and the app stayed "offline" until a refresh).
  useEffect(() => {
    let stream: LiveStream | null = null;
    let stop = false;
    const kinds = ["message", "turn_start", "thinking_delta", "text_delta", "thinking", "tool_call", "tool_result", "turn_end", "question", "question_answered", "worker_state", "notice", "threads_changed", "control", "run_state"];
    const on = (msg: MessageEvent) => {
      let e: AeEvent;
      try {
        e = JSON.parse(msg.data) as AeEvent;
      } catch {
        return;
      }
      if (e.kind === "threads_changed") return refetchSoon();
      // a project's run state, live (never a chat message: lib/timeline.ts isInternal); a threads_changed follows
      const rs = runFromEvent(e);
      if (rs) return setThreads((cur) => withRun(cur, rs.project, rs.run));
      applyEvents([e]);
      for (const l of listeners.current) l(e);
      // Activity in a thread whose listed worker isn't working: the list is stale, read it again (at most every 5 s).
      if (ACTIVITY.has(e.kind) && listLags(threadsRef.current, e.thread) && Date.now() - lagRefetchAt.current > 5_000) {
        lagRefetchAt.current = Date.now();
        refetchSoon();
      }
      if (!LIVE.has(e.kind) && ["message", "question", "question_answered", "worker_state", "turn_end", "turn_start"].includes(e.kind)) refetchSoon();
    };
    const reset = () => {
      loaded.current.clear();
      store.current = {};
      bump();
      void loadThreads();
    };
    // Back online, or the tab shows again: a stream the OS froze in the background reopens at once.
    const wake = () => stream?.check();
    const online = () => stream?.reconnect();
    // Offline: say so at once (a silent link otherwise reads "live" until the 40 s stall check)
    const offline = () => stream?.offline();
    void (async () => {
      const list = await loadThreads();
      void getJson<AppSettings>("/api/settings").then((s) => s && setSettings(s));
      if (stop) return;
      const since = Math.max(0, ...(list ?? []).map((t) => t.last?.event_id ?? 0));
      stream = openLiveStream({
        url: (from) => `/api/a/stream?ping=1${from ? `&since=${from}` : ""}`,
        kinds: [...kinds, "reset"],
        since,
        onState: setConnected,
        onReopen: () => void loadThreads(),
        onEvent: (msg) => (msg.type === "reset" ? reset() : on(msg)),
      });
      window.addEventListener("online", online);
      window.addEventListener("offline", offline);
      document.addEventListener("visibilitychange", wake);
    })();
    return () => {
      stop = true;
      stream?.close();
      window.removeEventListener("online", online);
      window.removeEventListener("offline", offline);
      document.removeEventListener("visibilitychange", wake);
    };
  }, [applyEvents, loadThreads, refetchSoon, bump]);

  /** First open of a thread: its newest page of history. */
  const ensureLoaded = useCallback(
    async (id: string) => {
      if (loaded.current.has(id)) return;
      loaded.current.add(id);
      const r = await getJson<{ events: AeEvent[]; more: boolean }>(`/api/a/threads/${encodeURIComponent(id)}/events?limit=200`);
      if (!r) {
        loaded.current.delete(id);
        return;
      }
      thread(id).more = r.more;
      applyEvents(r.events);
    },
    [applyEvents],
  );

  const loadOlder = useCallback(
    async (id: string) => {
      const s = store.current[id];
      if (!s || !s.more || s.oldestId == null) return;
      const r = await getJson<{ events: AeEvent[]; more: boolean }>(`/api/a/threads/${encodeURIComponent(id)}/events?limit=200&before=${s.oldestId}`);
      if (!r) return;
      thread(id).more = r.more;
      applyEvents(r.events);
    },
    [applyEvents],
  );

  /** Loads a thread back far enough to hold event `eventId` (an older search hit), at most `pages` pages. */
  const loadUntil = useCallback(
    async (id: string, eventId: number, pages = 25) => {
      await ensureLoaded(id);
      for (let i = 0; i < pages; i++) {
        const s = store.current[id];
        if (!s || !s.more || s.oldestId == null || s.oldestId <= eventId) return;
        await loadOlder(id);
      }
    },
    [ensureLoaded, loadOlder],
  );

  /** Server-side search over all stored messages (GET /app/v1/search); null when unreachable. */
  const searchAll = useCallback(async (q: string, limit = 20) => {
    const r = await getJson<{ events: AeEvent[] }>(`/api/a/search?q=${encodeURIComponent(q)}&limit=${limit}`);
    return r ? r.events : null;
  }, []);

  // Where each message of this session went (`to`), so Retry and Resend go the same way.
  const sentTo = useRef(new Map<string, "worker" | "aetheris" | undefined>());
  const post = useCallback(async (id: string, text: string, clientId: string, to: "worker" | "aetheris" | undefined, attachments: Attachment[]) => {
    // surface: where it was written (docs/protocol.md, "Surfaces"), decided per message (a window can be resized).
    const r = await postJson(`/api/a/threads/${encodeURIComponent(id)}/messages`, messageBody({ text, clientId, surface: webSurface(), to, attachments }));
    if (!r.ok) {
      store.current[id] = cloneThread(markFailed(thread(id), clientId));
      bump();
    }
    return r;
  }, [bump]); // eslint-disable-line react-hooks/exhaustive-deps

  const send = useCallback(async (id: string, text: string, to?: "worker" | "aetheris", attachments: Attachment[] = []) => {
    const clientId = `c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    sentTo.current.set(clientId, to);
    store.current[id] = cloneThread(addPending(thread(id), text, clientId, id, attachments));
    bump();
    return post(id, text, clientId, to, attachments);
  }, [bump, post]); // eslint-disable-line react-hooks/exhaustive-deps

  /** "Not sent · Retry": the same message again with the same client_id (the server dedupes). */
  const retry = useCallback(async (id: string, clientId: string) => {
    const it = thread(id).items.find((x) => x.type === "message" && x.message.clientId === clientId && x.message.failed);
    if (!it || it.type !== "message") return;
    it.message.failed = false;
    store.current[id] = cloneThread(thread(id));
    bump();
    return post(id, it.message.text, clientId, sentTo.current.get(clientId), it.message.attachments ?? []);
  }, [bump, post]); // eslint-disable-line react-hooks/exhaustive-deps

  /** "No reply yet · Resend": the same text again as a new message. */
  const resend = useCallback((id: string, key: string) => {
    const it = thread(id).items.find((x) => x.type === "message" && x.key === key);
    if (!it || it.type !== "message") return;
    const m = it.message;
    return send(id, m.text, m.clientId ? sentTo.current.get(m.clientId) : undefined, m.attachments ?? []);
  }, [send]); // eslint-disable-line react-hooks/exhaustive-deps

  /** "Ask Aetheris" from a project thread whose worker didn't answer. */
  const askAetheris = useCallback((project: string, text: string) => send("main", askText(project, text)), [send]);

  const control = useCallback(async (id: string, action: "interrupt" | "stop" | "pause" | "resume" | "archive" | "unarchive") => {
    const r = await postJson(`/api/a/threads/${encodeURIComponent(id)}/control`, { action });
    refetchSoon();
    return r;
  }, [refetchSoon]);

  /** The owner's budget controls (POST usage): the result is the new usage; the list refetches. */
  const usageAction = useCallback(async (body: UsageAction) => {
    const r = await postJson("/api/a/usage", body);
    if (r.ok && r.data.usage) {
      const u = r.data.usage as Usage;
      setThreads((ts) => ts?.map((t) => (t.kind === "main" ? { ...t, usage: u } : t)) ?? ts);
    }
    refetchSoon();
    return r;
  }, [refetchSoon]);

  const answer = useCallback((qid: string, text: string) => postJson(`/api/a/questions/${encodeURIComponent(qid)}/answer`, { answer: text }), []);

  const subscribe = useCallback((fn: (e: AeEvent) => void) => {
    listeners.current.add(fn);
    return () => void listeners.current.delete(fn);
  }, []);

  return { threads, states: store.current, connected, backendDown, settings, setSettings, ensureLoaded, loadOlder, loadUntil, searchAll, send, retry, resend, askAetheris, control, usageAction, answer, subscribe, reloadThreads: loadThreads };
}
