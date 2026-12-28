// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { afterEach, describe, expect, it, vi } from "vitest";
import { sendJson } from "@/components/api";
import { abortableSleep, joinStop, STOP_RETRIES, stopErrorText, stopWithRetry, type StopSend } from "@/lib/control";

type R = Awaited<ReturnType<StopSend>>;
const answer = (status: number, data: Record<string, unknown> = {}): R => ({ ok: status >= 200 && status < 300, status, data });
/** A send that answers from a list (the last one repeats), counting calls. */
function sends(...rs: R[]) {
  const calls: AbortSignal[] = [];
  const send: StopSend = async (signal) => (calls.push(signal), rs[Math.min(calls.length - 1, rs.length - 1)]);
  return { send, calls };
}
const noSleep = async () => {};

describe("stop retry loop: ends, never storms", () => {
  it("returns the first real answer without retrying", async () => {
    const { send, calls } = sends(answer(200, { ok: true, text: "Stopped." }));
    const o = await stopWithRetry("stop", send, { sleep: noSleep });
    expect(o).toEqual({ kind: "answer", ok: true, status: 200, data: { ok: true, text: "Stopped." } });
    expect(calls).toHaveLength(1);
  });

  it("retries 0/502/504 and gives up after exactly STOP_RETRIES attempts, one retry note between each", async () => {
    const { send, calls } = sends(answer(0), answer(502), answer(504));
    const notes: string[] = [];
    const sleep = vi.fn(async (_ms: number) => {});
    const o = await stopWithRetry("stop-agents", send, { sleep, onRetry: (t) => notes.push(t) });
    expect(o).toEqual({ kind: "gave-up", status: 504 });
    expect(calls).toHaveLength(STOP_RETRIES);
    expect(notes).toHaveLength(STOP_RETRIES - 1);
    expect(sleep).toHaveBeenCalledTimes(STOP_RETRIES - 1);
    expect(sleep.mock.calls.every(([ms]) => ms === 5_000)).toBe(true);
    expect(notes[0]).toContain("attempt 2 of");
  });

  it("does not retry 401, 403, 409, 503 or a 500 that reached the control service", async () => {
    for (const s of [401, 403, 409, 500, 503]) {
      const { send, calls } = sends(answer(s));
      expect((await stopWithRetry("stop", send, { sleep: noSleep })).kind).toBe("answer");
      expect(calls).toHaveLength(1);
    }
  });

  it("stops at once, with no further request, when the page unmounts during the wait", async () => {
    vi.useFakeTimers();
    try {
      const ac = new AbortController();
      const { send, calls } = sends(answer(0));
      const p = stopWithRetry("stop", send, { signal: ac.signal });
      await vi.advanceTimersByTimeAsync(1_000);   // first attempt failed, now waiting 5 s
      ac.abort();
      expect(await p).toEqual({ kind: "cancelled" });
      await vi.advanceTimersByTimeAsync(120_000);
      expect(calls).toHaveLength(1);
      expect(vi.getTimerCount()).toBe(0);         // the retry timer was cleared, not left to fire
    } finally {
      vi.useRealTimers();
    }
  });

  it("passes the abort signal to the request, and an abort during the request ends the loop", async () => {
    const ac = new AbortController();
    let seen: AbortSignal | null = null;
    const send: StopSend = async (signal) => {
      seen = signal;
      ac.abort();
      return answer(0);
    };
    expect(await stopWithRetry("stop", send, { signal: ac.signal, sleep: noSleep })).toEqual({ kind: "cancelled" });
    expect(seen).toBe(ac.signal);
  });

  it("an already-aborted signal sends nothing", async () => {
    const ac = new AbortController();
    ac.abort();
    const { send, calls } = sends(answer(200));
    expect(await stopWithRetry("stop", send, { signal: ac.signal })).toEqual({ kind: "cancelled" });
    expect(calls).toHaveLength(0);
  });

  it("stops retrying when the stream shows the stop took effect while a retry was pending", async () => {
    let held = false;
    const { send, calls } = sends(answer(504));
    const sleep = async () => void (held = true);   // the hold event arrives during the 5 s wait
    expect(await stopWithRetry("stop", send, { sleep, done: () => held })).toEqual({ kind: "confirmed" });
    expect(calls).toHaveLength(1);
  });

  it("a real answer wins over done(): its text is what the owner sees", async () => {
    const { send } = sends(answer(200, { ok: true, text: "Stopped (forced)." }));
    expect((await stopWithRetry("stop", send, { done: () => true, sleep: noSleep })).kind).toBe("answer");
  });
});

describe("abortableSleep", () => {
  it("resolves at once for an aborted signal and after ms otherwise", async () => {
    vi.useFakeTimers();
    try {
      const ac = new AbortController();
      let done = false;
      void abortableSleep(5_000, ac.signal).then(() => (done = true));
      await vi.advanceTimersByTimeAsync(4_999);
      expect(done).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(done).toBe(true);
      ac.abort();
      await abortableSleep(5_000, ac.signal);   // would hang under fake timers if it waited
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("a stop's error says what happened, whatever the body", () => {
  it("401: signed out, nothing stopped", () => {
    expect(stopErrorText(401, {})).toBe("You're signed out, so nothing was stopped. Sign in again, then Stop.");
  });
  it("403: not allowed, with the server's reason", () => {
    expect(stopErrorText(403, { error: "this device lacks the chat scope" })).toContain("lacks the chat scope");
    expect(stopErrorText(403, {})).toContain("Not allowed");
  });
  it("the control service's text first, then its error", () => {
    expect(stopErrorText(200, { ok: false, text: "2 processes are left." })).toBe("2 processes are left.");
    expect(stopErrorText(503, { error: "AETHERIS_APP_TOKEN is not set on the web server" })).toContain("AETHERIS_APP_TOKEN");
  });
  it("a 5xx with no JSON body names the status instead of a bare failure", () => {
    expect(stopErrorText(500, {})).toBe("The server answered 500. Nothing was confirmed stopped.");
  });
});

describe("sendJson never throws on a body that isn't a JSON object", () => {
  afterEach(() => vi.unstubAllGlobals());
  const reply = (body: string, status: number) => vi.stubGlobal("fetch", vi.fn(async () => new Response(body, { status, headers: { "content-type": "text/html" } })));

  it("HTML 502 from a proxy: empty data, the status kept", async () => {
    reply("<html>Bad Gateway</html>", 502);
    expect(await sendJson("/api/a/control/hold", {})).toEqual({ ok: false, status: 502, data: {} });
  });
  it("JSON null / a string / an array: empty data (reading data.ok must not throw)", async () => {
    for (const b of ["null", '"oops"', "[1]"]) {
      reply(b, 200);
      const r = await sendJson("/api/a/control/hold", {});
      expect(r.data).toEqual({});
      expect(r.data.ok).toBeUndefined();
    }
  });
  it("the caller's abort cancels the request (status 0), combined with the timeout", async () => {
    vi.stubGlobal("fetch", vi.fn((_u: string, init: RequestInit) => new Promise((_ok, fail) => init.signal?.addEventListener("abort", () => fail(new DOMException("aborted", "AbortError"))))));
    const ac = new AbortController();
    const p = sendJson("/api/a/control/hold", {}, "POST", 32_000, ac.signal);
    ac.abort();
    expect((await p).status).toBe(0);
  });
});

describe("one stop per target at a time (a double click sends one stop)", () => {
  it("a second Stop while one is pending joins it: one loop, same result, both hear the retry notes", async () => {
    const pending = new Map<string, { result: Promise<string>; listeners: Set<(t: string) => void> }>();
    let release!: (v: string) => void;
    let notify!: (t: string) => void;
    const start = vi.fn((n: (t: string) => void) => ((notify = n), new Promise<string>((ok) => (release = ok))));
    const a: string[] = [], b: string[] = [];
    const p1 = joinStop(pending, "stop", (t) => a.push(t), start);
    const p2 = joinStop(pending, "stop", (t) => b.push(t), start);
    expect(start).toHaveBeenCalledTimes(1);
    notify("trying again");
    expect(a).toEqual(["trying again"]);
    expect(b).toEqual(["trying again"]);
    release("Stopped.");
    expect(await p1).toBe("Stopped.");
    expect(await p2).toBe("Stopped.");
    expect(pending.size).toBe(0);
    // settled: the next Stop is a new one
    void joinStop(pending, "stop", undefined, start);
    expect(start).toHaveBeenCalledTimes(2);
  });
  it("different targets don't block each other, and a failed stop frees its slot", async () => {
    const pending = new Map<string, { result: Promise<string>; listeners: Set<(t: string) => void> }>();
    const start = vi.fn(async () => "ok");
    await Promise.all([joinStop(pending, "stop", undefined, start), joinStop(pending, "stop-agents", undefined, start)]);
    expect(start).toHaveBeenCalledTimes(2);
    await expect(joinStop(pending, "stop", undefined, () => Promise.reject(new Error("boom")))).rejects.toThrow("boom");
    expect(pending.size).toBe(0);
  });
});

describe("the stop routes refuse a body that isn't a JSON object before forwarding it", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("400, and nothing reaches the control service or the orchestrator", async () => {
    const { forwardControl } = await import("@/lib/backend");
    process.env.AETHERIS_APP_TOKEN = "t";
    process.env.AETHERIS_API_URL = "http://aetheris:8787";
    const fetched = vi.fn(async () => Response.json({ ok: true }));
    vi.stubGlobal("fetch", fetched);
    for (const body of ["not json", "[1]", "null", '"stop"']) {
      const res = await forwardControl(new Request("http://web/api/a/control/stop-agents", { method: "POST", body }), "control/stop-agents");
      expect(res.status).toBe(400);
    }
    expect(fetched).not.toHaveBeenCalled();
    const ok = await forwardControl(new Request("http://web/api/a/control/stop-agents", { method: "POST", body: '{"confirm":true}' }), "control/stop-agents");
    expect(ok.status).toBe(200);
    expect(fetched).toHaveBeenCalledTimes(1);
  });
});
