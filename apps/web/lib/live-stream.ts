// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

/**
 * The event stream, kept alive (docs/protocol.md, "Stream"). A bare EventSource does not do this alone:
 * - when the server answers a reconnect with an error (a 502 while the orchestrator restarts or is busy) the browser
 *   gives up for good (readyState CLOSED), and the app showed "offline" until a page refresh;
 * - a link that silently stops delivering (a proxy holding a dead connection) never fires `error` at all.
 * Here a closed stream is reopened with backoff (1 s, 2 s, 4 s … at most 10 s) from the last event id, and a stream
 * with no frame for `staleMs` (the server sends `event: ping` every 15 s with `ping=1`) is closed and reopened.
 * `onState(true)` = live: the stream is open and delivering.
 */

export interface EventSourceLike {
  readyState: number;
  onopen: ((ev: Event) => unknown) | null;
  onerror: ((ev: Event) => unknown) | null;
  addEventListener(kind: string, fn: (msg: MessageEvent) => void): void;
  close(): void;
}

export interface LiveStreamOptions {
  /** The stream URL resuming after `since` (0 = live only). */
  url: (since: number) => string;
  /** Event names to listen for (EventSource only dispatches named events to their listeners). */
  kinds: string[];
  onEvent: (msg: MessageEvent) => void;
  onState: (live: boolean) => void;
  /** After the stream came back (not the first open): refetch what may have changed meanwhile. */
  onReopen?: () => void;
  since?: number;
  staleMs?: number;
  maxBackoffMs?: number;
  /** Tests: a fake EventSource and clock. */
  create?: (url: string) => EventSourceLike;
  now?: () => number;
}

export const STALE_MS = 40_000;      // 2-3 missed 15 s pings
export const MAX_BACKOFF_MS = 10_000;
const CLOSED = 2;

export interface LiveStream {
  close(): void;
  /** Reopen now (the network came back, the tab shows again after a long time). */
  reconnect(): void;
  /** The device went offline (window "offline"): not live until the stream opens again ("online" reconnects). */
  offline(): void;
  lastId(): number;
  /** Close and reopen when nothing arrived for staleMs. Called on a timer; tests call it directly. */
  check(): void;
}

export function backoff(attempt: number, max = MAX_BACKOFF_MS): number {
  return Math.min(max, 1000 * 2 ** Math.max(0, attempt));
}

export function openLiveStream(o: LiveStreamOptions): LiveStream {
  const now = o.now ?? (() => Date.now());
  const create = o.create ?? ((url: string) => new EventSource(url) as unknown as EventSourceLike);
  const staleMs = o.staleMs ?? STALE_MS;
  let last = o.since ?? 0;
  let es: EventSourceLike | null = null;
  let stopped = false;
  let opened = false;
  let attempt = 0;
  let alive = now();
  let retry: ReturnType<typeof setTimeout> | null = null;

  const live = () => {
    alive = now();
  };

  const drop = () => {
    if (es) {
      es.onopen = es.onerror = null;
      es.close();
      es = null;
    }
  };

  const connect = () => {
    if (stopped) return;
    if (retry) clearTimeout(retry);
    retry = null;
    drop();
    live();   // a fresh attempt gets a full staleMs before it counts as stalled
    const s = create(o.url(last));
    es = s;
    s.onopen = () => {
      if (es !== s) return;
      live();
      attempt = 0;
      o.onState(true);
      if (opened) o.onReopen?.();
      opened = true;
    };
    s.onerror = () => {
      if (es !== s) return;
      o.onState(false);
      // CONNECTING: the browser retries by itself (with Last-Event-ID). CLOSED: it gave up; we reopen.
      if (s.readyState === CLOSED) later();
    };
    const on = (msg: MessageEvent) => {
      if (es !== s) return;
      live();
      const id = Number(msg.lastEventId);
      if (msg.lastEventId && Number.isFinite(id) && id > last) last = id;
      o.onEvent(msg);
    };
    for (const k of o.kinds) s.addEventListener(k, on);
    s.addEventListener("ping", () => {
      if (es === s) live();
    });
  };

  const later = () => {
    drop();
    if (stopped || retry) return;
    retry = setTimeout(connect, backoff(attempt++, o.maxBackoffMs));
  };

  connect();
  const timer = setInterval(() => check(), 5_000);

  function check() {
    if (stopped || retry || !es) return;
    if (now() - alive > staleMs) {
      o.onState(false);
      connect();
    }
  }

  return {
    close() {
      stopped = true;
      clearInterval(timer);
      if (retry) clearTimeout(retry);
      drop();
    },
    reconnect: connect,
    offline: () => o.onState(false),
    lastId: () => last,
    check,
  };
}
