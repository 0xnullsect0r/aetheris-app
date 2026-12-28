// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { afterEach, describe, expect, it, vi } from "vitest";

const backend = vi.hoisted(() => ({ since: [] as (string | null)[], body: null as ReadableStream<Uint8Array> | null }));
vi.mock("@/lib/guest-api", async (orig) => ({
  ...(await orig<typeof import("@/lib/guest-api")>()),
  guestBackendStream: async (_c: unknown, since: string | null) => {
    backend.since.push(since);
    return new Response(backend.body, { status: 200 });
  },
}));

import { guestStream, keepAlive, PING_MS, RECHECK_MS, resumePoint } from "@/lib/guest-stream";
import type { GuestCaller } from "@/lib/guest-auth";

describe("resumePoint", () => {
  it("takes the later of ?after= and Last-Event-ID (a browser reconnect keeps the old URL)", () => {
    expect(resumePoint("10", "42")).toBe("42");
    expect(resumePoint("42", "10")).toBe("42");
    expect(resumePoint(null, "7")).toBe("7");
    expect(resumePoint("7", null)).toBe("7");
  });
  it("ignores anything that is not an id", () => {
    expect(resumePoint(null, null)).toBeNull();
    expect(resumePoint("x", "")).toBeNull();
    expect(resumePoint("5; drop", "9")).toBe("9");
  });
});

describe("keepAlive", () => {
  it("is an event: ping frame with ?ping=1, a comment without", () => {
    expect(keepAlive(true)).toBe("event: ping\ndata: {}\n\n");
    expect(keepAlive(false)).toBe(": ping\n\n");
  });
});

describe("guestStream keep-alive", () => {
  afterEach(() => vi.useRealTimers());

  it("sends a ping frame while the backend is quiet, so the browser's stall check does not reopen a healthy stream", async () => {
    vi.useFakeTimers();
    backend.body = new ReadableStream<Uint8Array>({ start() {} });   // open, never sends
    const ac = new AbortController();
    const res = guestStream({ kind: "guest" } as unknown as GuestCaller, "5", ac.signal, () => ["a"], true);
    const reader = res.body!.getReader();
    const dec = new TextDecoder();
    expect(dec.decode((await reader.read()).value)).toBe(": connected\n\n");
    await vi.advanceTimersByTimeAsync(PING_MS + RECHECK_MS);
    expect(dec.decode((await reader.read()).value)).toBe("event: ping\ndata: {}\n\n");
    expect(backend.since).toEqual(["5"]);
    ac.abort();
    await reader.cancel();
  });
});
