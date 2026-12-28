// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { backoff, openLiveStream, type EventSourceLike } from "@/lib/live-stream";

class FakeES implements EventSourceLike {
  readyState = 0;
  onopen: ((ev: Event) => unknown) | null = null;
  onerror: ((ev: Event) => unknown) | null = null;
  closed = false;
  listeners = new Map<string, ((m: MessageEvent) => void)[]>();
  constructor(public url: string) {}
  addEventListener(kind: string, fn: (m: MessageEvent) => void) {
    this.listeners.set(kind, [...(this.listeners.get(kind) ?? []), fn]);
  }
  close() {
    this.closed = true;
    this.readyState = 2;
  }
  open() {
    this.readyState = 1;
    this.onopen?.(new Event("open"));
  }
  emit(kind: string, id: number | null, data = "{}") {
    for (const fn of this.listeners.get(kind) ?? []) fn({ type: kind, data, lastEventId: id == null ? "" : String(id) } as MessageEvent);
  }
  fail(closed: boolean) {
    this.readyState = closed ? 2 : 0;
    this.onerror?.(new Event("error"));
  }
}

describe("openLiveStream", () => {
  let made: FakeES[];
  let t: number;
  beforeEach(() => {
    vi.useFakeTimers();
    made = [];
    t = 0;
  });
  afterEach(() => vi.useRealTimers());

  const start = (since = 0) => {
    const states: boolean[] = [];
    const got: string[] = [];
    const reopened: number[] = [];
    const s = openLiveStream({
      url: (from) => `/s?since=${from}`,
      kinds: ["message"],
      since,
      onState: (v) => states.push(v),
      onEvent: (m) => got.push(m.lastEventId),
      onReopen: () => reopened.push(1),
      create: (url) => {
        const e = new FakeES(url);
        made.push(e);
        return e;
      },
      now: () => t,
    });
    return { s, states, got, reopened };
  };

  it("is live on open and resumes from the last event id after the browser gave up (a 502)", () => {
    const { s, states, reopened } = start(10);
    expect(made[0].url).toBe("/s?since=10");
    made[0].open();
    made[0].emit("message", 11);
    made[0].emit("message", 12);
    expect(states).toEqual([true]);
    made[0].fail(true);                     // the proxy answered the browser's retry with an error: CLOSED for good
    expect(states).toEqual([true, false]);
    expect(made[0].closed).toBe(true);
    vi.advanceTimersByTime(999);
    expect(made.length).toBe(1);
    vi.advanceTimersByTime(1);              // 1 s later: reopened from id 12, no page refresh
    expect(made[1].url).toBe("/s?since=12");
    made[1].fail(true);                     // still down: backs off (2 s)
    vi.advanceTimersByTime(1999);
    expect(made.length).toBe(2);
    vi.advanceTimersByTime(1);
    made[2].open();
    expect(states.at(-1)).toBe(true);
    expect(reopened.length).toBe(1);        // the list is refetched after a reopen
    s.close();
  });

  it("leaves a CONNECTING stream to the browser's own retry", () => {
    const { s, states } = start();
    made[0].open();
    made[0].fail(false);
    vi.advanceTimersByTime(5000);
    expect(made.length).toBe(1);
    expect(states).toEqual([true, false]);
    made[0].open();
    expect(states).toEqual([true, false, true]);
    s.close();
  });

  it("reopens a stream that stopped delivering (no frame or ping for staleMs)", () => {
    const { s, states } = start(5);
    made[0].open();
    t = 30_000;
    made[0].emit("ping", null);             // pings keep it alive
    t = 60_000;
    s.check();
    expect(made.length).toBe(1);
    t = 71_000;                              // 41 s since the last frame
    s.check();
    expect(made.length).toBe(2);
    expect(made[0].closed).toBe(true);
    expect(made[1].url).toBe("/s?since=5");
    expect(states.at(-1)).toBe(false);
    made[0].emit("message", 99);            // the old stream's late frames are ignored
    expect(s.lastId()).toBe(5);
    s.close();
  });

  it("backs off to at most 10 s and stops after close", () => {
    expect([0, 1, 2, 3, 4, 9].map((a) => backoff(a))).toEqual([1000, 2000, 4000, 8000, 10000, 10000]);
    const { s } = start();
    made[0].fail(true);
    s.close();
    vi.advanceTimersByTime(60_000);
    expect(made.length).toBe(1);
  });
});

describe("offline", () => {
  it("reports not live at once, and live again when the reopened stream opens", async () => {
    const { openLiveStream } = await import("@/lib/live-stream");
    const states: boolean[] = [];
    const made: { onopen: ((e: Event) => unknown) | null; onerror: ((e: Event) => unknown) | null; readyState: number; addEventListener(): void; close(): void }[] = [];
    const s = openLiveStream({
      url: () => "/s", kinds: [], onEvent: () => {}, onState: (v) => states.push(v),
      create: () => { const x = { onopen: null, onerror: null, readyState: 0, addEventListener() {}, close() {} }; made.push(x); return x; },
    });
    made[0].onopen?.(new Event("open"));
    s.offline();
    s.reconnect();
    made[1].onopen?.(new Event("open"));
    s.close();
    expect(states).toEqual([true, false, true]);
  });
});
