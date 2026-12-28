// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CONTROL_HEALTH_TIMEOUT_MS, CONTROL_SERVICE_PATHS, CONTROL_STATE_TIMEOUT_MS, CONTROL_TIMEOUT_MS, controlUrl, forwardControl, forwardRoute } from "@/lib/backend";
import { agentTitle, applyControlEvent, dropStatus, holdText, parseControl, retryableStop, runningAgents, STOP_RETRIES, stopAllText, stopGaveUpText, stoppable, stopResult, stopRetryText, statusText, waitingText } from "@/lib/control";

describe("the owner's controls are forwarded (docs/protocol.md, \"Owner controls\")", () => {
  it("allows exactly the control routes, with the owner's scopes", () => {
    expect(forwardRoute(["control"], "GET")).toEqual({ path: "control", need: "status" });
    expect(forwardRoute(["control", "hold"], "POST")).toEqual({ path: "control/hold", need: "chat" });
    expect(forwardRoute(["control", "stop-agents"], "POST")).toEqual({ path: "control/stop-agents", need: "chat" });
    expect(forwardRoute(["control", "read-now"], "POST")).toEqual({ path: "control/read-now", need: "chat" });
    expect(forwardRoute(["control", "health"], "GET")).toEqual({ path: "control/health", need: "status" });
    expect(forwardRoute(["threads", "project:x", "control"], "POST")?.need).toBe("chat");
  });
  it("refuses other methods and paths under control", () => {
    expect(forwardRoute(["control"], "POST")).toBeNull();
    expect(forwardRoute(["control", "hold"], "GET")).toBeNull();
    expect(forwardRoute(["control", "reboot"], "POST")).toBeNull();
    expect(forwardRoute(["control", "hold", "x"], "POST")).toBeNull();
  });
});

describe("control state", () => {
  const full = {
    hold: { active: true, since: 1797000000.5, by: "owner", reason: "looping", source: "flag" },
    main: { busy: true, pending: 3, activity: "Bash: pnpm test" },
    agents: { live: 2, cap: 4 },
  };

  it("parses GET control", () => {
    const c = parseControl(full);
    expect(c.hold).toEqual(full.hold);
    expect(c.main).toEqual(full.main);
    expect(c.agents).toEqual({ live: 2, cap: 4 });
  });

  it("treats a missing or odd body as nothing going on", () => {
    const c = parseControl({ hold: { active: "yes", source: "bogus" }, main: { pending: -2 } });
    expect(c.hold.active).toBe(false);
    expect(c.hold.source).toBe("");
    expect(c.main.pending).toBe(0);
    expect(parseControl(null).agents).toEqual({ live: 0, cap: 0 });
  });

  it("folds control events: hold and inbox, each on its own", () => {
    let c = applyControlEvent(parseControl(full), { inbox: { pending: 0, busy: false } });
    expect(c.main.pending).toBe(0);
    expect(c.main.busy).toBe(false);
    expect(c.hold.active).toBe(true);
    c = applyControlEvent(c, { hold: { active: false } });
    expect(c.hold.active).toBe(false);
    expect(c.agents.live).toBe(2);
    expect(applyControlEvent(null, { inbox: { pending: 2 } }).main.pending).toBe(2);
  });

  it("keeps the brain's still-working lines by key, removes them on clear, and ignores events without one", () => {
    const st = (key: string, text: string, background = false) => ({ status: { key, text, elapsed: 12, activity: "x", background } });
    let c = applyControlEvent(parseControl(full), st("main", "Still working on: reading mail (12 s)"), 1_000);
    c = applyControlEvent(c, st("main#bg", "Still working on: digest (background) (30 s)", true), 2_000);
    expect(c.status.main).toEqual({ text: "Still working on: reading mail (12 s)", elapsed: 12, activity: "x", background: false, at: 1_000 });
    expect(statusText(c, 3_000)).toEqual({ main: "Still working on: reading mail (12 s)", background: ["Still working on: digest (background) (30 s)"] });
    c = applyControlEvent(c, st("main", "Still working on: reading mail (17 s)"), 6_000);
    expect(statusText(c, 6_000).main).toBe("Still working on: reading mail (17 s)");
    expect(applyControlEvent(c, { inbox: { pending: 1 } }).status).toBe(c.status);   // absent: untouched
    expect(applyControlEvent(c, { status: { text: "no key" } }).status).toBe(c.status);
    c = applyControlEvent(c, { status: { key: "main", clear: true } });
    expect(statusText(c, 6_000)).toEqual({ main: null, background: ["Still working on: digest (background) (30 s)"] });
    expect(parseControl(full).status).toEqual({});
  });

  it("drops the status lines on a turn_end, and stale ones after 120 s without an update", () => {
    let c = applyControlEvent(null, { status: { key: "a", text: "Still working on: a (11 s)" } }, 0);
    c = applyControlEvent(c, { status: { key: "b", text: "Still working on: b (11 s)" } }, 100_000);
    expect(statusText(c, 125_000).main).toBe("Still working on: b (11 s)");   // a is stale, not shown
    expect(Object.keys(dropStatus(c, 125_000)!.status)).toEqual(["b"]);
    expect(dropStatus(c, 50_000)).toBe(c);   // nothing stale: same object
    expect(dropStatus(c)!.status).toEqual({});
    expect(dropStatus(null)).toBeNull();
  });

  it("says it plainly", () => {
    expect(holdText(parseControl(full).hold)).toBe("Aetheris is on hold — looping");
    expect(holdText({ ...parseControl(full).hold, reason: " " })).toBe("Aetheris is on hold");
    expect(waitingText(parseControl(full))).toBe("3 messages waiting");
    expect(waitingText(applyControlEvent(parseControl(full), { inbox: { pending: 1 } }))).toBe("1 message waiting");
    expect(waitingText(applyControlEvent(parseControl(full), { inbox: { pending: 0 } }))).toBeNull();
    expect(waitingText(null)).toBeNull();
  });

  it("warns before a bulk stop with who will be stopped", () => {
    const threads = [
      { kind: "project", title: "Lapboard", project: "lapboard", worker: { id: "w1a2b" } },
      { kind: "project", title: "Enclave", project: "enclave", worker: null },
    ];
    expect(agentTitle(threads, "w1a2b")).toBe("Lapboard (w1a2b)");
    expect(agentTitle(threads, "enclave")).toBe("Enclave");
    expect(agentTitle(threads, "zzz")).toBeUndefined();
    expect(stopAllText(["w1a2b", "zzz"], (id) => agentTitle(threads, id))).toBe("This ends all 2 agents now: Lapboard (w1a2b), zzz. Their sessions end; a new message starts them again.");
    expect(stopAllText(["w1a2b"], () => undefined)).toMatch(/^This ends 1 agent now: w1a2b\./);
    expect(stopAllText([], () => undefined)).toMatch(/nothing to stop/);
  });

  it("offers a row's Stop only for a live agent", () => {
    expect(stoppable({ state: "running" })).toBe(true);
    expect(stoppable({ state: "background" })).toBe(true);
    expect(stoppable({ state: "idle" })).toBe(true);
    expect(stoppable({ state: "suspended" })).toBe(false);
    expect(stoppable({ state: "stopped" })).toBe(false);
    expect(stoppable(null)).toBe(false);
  });

  it("lists the agents a Stop all would end: live, unarchived project workers", () => {
    const threads = [
      { id: "main", kind: "main", worker: null },
      { id: "project:a", kind: "project", worker: { state: "running" } },
      { id: "project:b", kind: "project", worker: { state: "stopped" } },
      { id: "project:c", kind: "project", archived: true, worker: { state: "idle" } },
      { id: "project:d", kind: "project", worker: { state: "background" } },
    ];
    expect(runningAgents(threads).map((t) => t.id)).toEqual(["project:a", "project:d"]);
    expect(runningAgents(null)).toEqual([]);
  });

  it("says what Stop Aetheris did, briefly", () => {
    expect(stopResult({ ok: true, killed: true, tools: 0, dropped: 0 })).toBe("Stopped.");
    expect(stopResult({ ok: true, killed: true, tools: 2, dropped: 1 })).toBe("Stopped. 2 tool calls aborted. 1 queued message dropped.");
    expect(stopResult({ ok: true, killed: false, tools: 0, dropped: 0 })).toBe("Nothing was running.");
    expect(stopResult({ ok: true, hold: {} })).toBe("Stopped.");
  });
  it("shows the control service's own text as it is", () => {
    const text = "The brain didn't answer the stop within 3 s. Killed 1 orchestrator Claude Code process (5000). Hold set. The brain was unresponsive, so it was restarted hard. Agents keep running.";
    expect(stopResult({ ok: true, path: "forced", killed: ["5000"], restarted: true, text })).toBe(text);
    expect(stopResult({ ok: true, path: "brain", killed: [], text: "  Stopped.  " })).toBe("Stopped.");
  });
});

describe("control calls go to the control service first (it works while the orchestrator is wedged)", () => {
  const env = { ...process.env };
  afterEach(() => {
    vi.unstubAllGlobals();
    process.env = { ...env };
  });
  const stop = () => new Request("http://x/api/a/control/hold", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "stop" }) });

  it("derives the control service's URL from the backend's, port 8788", () => {
    delete process.env.AETHERIS_CONTROL_URL;
    process.env.AETHERIS_API_URL = "http://aetheris:8787/";
    expect(controlUrl()).toBe("http://aetheris:8788");
    process.env.AETHERIS_API_URL = "https://brain.example.test";
    expect(controlUrl()).toBe("https://brain.example.test:8788");
    process.env.AETHERIS_CONTROL_URL = "http://10.0.0.9:9999/";
    expect(controlUrl()).toBe("http://10.0.0.9:9999");
  });

  it("passes the control service's answer on, with the app token and the body", async () => {
    process.env.AETHERIS_APP_TOKEN = "t";
    process.env.AETHERIS_API_URL = "http://aetheris:8787";
    delete process.env.AETHERIS_CONTROL_URL;
    const seen: { url: string; auth: string | null; body: string }[] = [];
    vi.stubGlobal("fetch", async (u: string | URL, init: RequestInit) => {
      seen.push({ url: String(u), auth: new Headers(init.headers).get("authorization"), body: String(init.body) });
      return Response.json({ ok: true, path: "forced", killed: ["5000"], restarted: true, text: "Forced." });
    });
    const res = await forwardControl(stop(), "control/hold");
    expect(res.status).toBe(200);
    expect(res.headers.get("x-aetheris-control")).toBe("service");
    expect(((await res.json()) as { text: string }).text).toBe("Forced.");
    expect(seen).toHaveLength(1);
    expect(seen[0]).toEqual({ url: "http://aetheris:8788/app/v1/control/hold", auth: "Bearer t", body: '{"action":"stop"}' });
  });

  it("falls back to the orchestrator's own route when the control service is unreachable", async () => {
    process.env.AETHERIS_APP_TOKEN = "t";
    process.env.AETHERIS_API_URL = "http://aetheris:8787";
    delete process.env.AETHERIS_CONTROL_URL;
    const urls: string[] = [];
    vi.stubGlobal("fetch", async (u: string | URL, init: RequestInit) => {
      urls.push(String(u));
      if (String(u).includes(":8788")) throw new TypeError("fetch failed");
      return Response.json({ ok: true, killed: true, tools: 0, dropped: 0, echo: String(init.body) });
    });
    const res = await forwardControl(stop(), "control/hold");
    expect(urls).toEqual(["http://aetheris:8788/app/v1/control/hold", "http://aetheris:8787/app/v1/control/hold"]);
    expect(res.headers.get("x-aetheris-control")).toBe("brain");
    expect(((await res.json()) as { echo: string }).echo).toBe('{"action":"stop"}');
  });

  it("falls back on an older control service without the route (404), not on its own errors", async () => {
    process.env.AETHERIS_APP_TOKEN = "t";
    process.env.AETHERIS_API_URL = "http://aetheris:8787";
    let n = 0;
    vi.stubGlobal("fetch", async (u: string | URL) => (n++, String(u).includes(":8788") ? Response.json({ error: "not found" }, { status: 404 }) : Response.json({ ok: true })));
    expect((await forwardControl(stop(), "control/hold")).headers.get("x-aetheris-control")).toBe("brain");
    expect(n).toBe(2);
    n = 0;
    vi.stubGlobal("fetch", async () => (n++, Response.json({ error: "action must be stop or resume" }, { status: 422 })));
    const res = await forwardControl(stop(), "control/hold");
    expect(res.status).toBe(422);
    expect(n).toBe(1);
  });

});

describe("forwardControl against control_service.py's contract", () => {
  const env = { ...process.env };
  type Seen = { url: string; method: string; auth: string | null; body: string | undefined; device: string | null };
  let seen: Seen[] = [];
  const SERVICE = "http://aetheris:8788/app/v1/";
  const BRAIN = "http://aetheris:8787/app/v1/";
  /** fetch: `service` answers the control service's URL (a Response, or throws), the brain echoes what it got. */
  function stub(service: (init: RequestInit) => Response | Promise<Response>) {
    vi.stubGlobal("fetch", async (u: string | URL, init: RequestInit) => {
      const h = new Headers(init.headers);
      seen.push({ url: String(u), method: String(init.method), auth: h.get("authorization"), body: init.body === undefined ? undefined : String(init.body), device: h.get("x-aetheris-device-id") });
      if (String(u).startsWith(SERVICE)) return service(init);
      return Response.json({ via: "brain", method: init.method, body: init.body === undefined ? null : String(init.body) });
    });
  }
  const post = (path: string, body: unknown) => new Request(`http://x/api/a/${path}`, { method: "POST", headers: { "content-type": "application/json", "user-agent": "UA/1" }, body: JSON.stringify(body) });
  const get = (path: string) => new Request(`http://x/api/a/${path}`);
  beforeEach(() => {
    seen = [];
    process.env.AETHERIS_APP_TOKEN = "tok";
    process.env.AETHERIS_API_URL = "http://aetheris:8787";
    delete process.env.AETHERIS_CONTROL_URL;
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.useRealTimers();
    process.env = { ...env };
  });

  it("returns the service's 200 body byte for byte, marked service, never asking the brain", async () => {
    const raw = '{"ok":true,"path":"forced","killed":["5000"],"restarted":true,"hold":{"active":true},"text":"Forced."}';
    stub(() => new Response(raw, { status: 200, headers: { "content-type": "application/json; charset=utf-8" } }));
    const res = await forwardControl(post("control/hold", { action: "stop", reason: "r" }), "control/hold");
    expect(res.status).toBe(200);
    expect(await res.text()).toBe(raw);
    expect(res.headers.get("content-type")).toBe("application/json; charset=utf-8");
    expect(res.headers.get("x-aetheris-control")).toBe("service");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(seen.map((s) => s.url)).toEqual([SERVICE + "control/hold"]);
  });

  it("GET control/health: no body, the short timeout, the token", async () => {
    const spy = vi.spyOn(AbortSignal, "timeout");
    stub(() => Response.json({ ok: true, service: "control", pid: 1, brain: { healthy: true } }));
    const res = await forwardControl(get("control/health"), "control/health");
    expect(((await res.json()) as { service: string }).service).toBe("control");
    expect(seen).toEqual([{ url: SERVICE + "control/health", method: "GET", auth: "Bearer tok", body: undefined, device: null }]);
    expect(spy).toHaveBeenCalledWith(CONTROL_HEALTH_TIMEOUT_MS);
  });

  it("GET control goes to the service (it answers while the orchestrator is wedged), with its own timeout", async () => {
    expect(CONTROL_SERVICE_PATHS.has("control")).toBe(true);
    const spy = vi.spyOn(AbortSignal, "timeout");
    stub(() => Response.json({ hold: { active: false }, main: { busy: false }, brain_unreachable: true }));
    const res = await forwardControl(get("control"), "control");
    expect(((await res.json()) as { brain_unreachable: boolean }).brain_unreachable).toBe(true);
    expect(seen.map((s) => s.url)).toEqual([SERVICE + "control"]);
    expect(spy).toHaveBeenCalledWith(CONTROL_STATE_TIMEOUT_MS);
  });

  it("GET control on an older service without the route (404) asks the orchestrator", async () => {
    stub(() => Response.json({ error: "not found" }, { status: 404 }));
    const res = await forwardControl(get("control"), "control");
    expect(res.headers.get("x-aetheris-control")).toBe("brain");
    expect(seen.map((s) => s.url)).toEqual([SERVICE + "control", BRAIN + "control"]);
  });

  it("gives the POSTs long enough for the service's forced paths (~20 s)", async () => {
    const spy = vi.spyOn(AbortSignal, "timeout");
    stub(() => Response.json({ ok: true }));
    await forwardControl(post("control/stop-agents", { confirm: true }), "control/stop-agents");
    expect(spy).toHaveBeenCalledWith(CONTROL_TIMEOUT_MS);
    expect(CONTROL_TIMEOUT_MS).toBeGreaterThanOrEqual(20_000);
  });

  it("connection refused: the brain's route, with method, body, token, user agent and device", async () => {
    stub(() => { throw new TypeError("fetch failed", { cause: Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" }) }); });
    const device = { id: 7, kind: "phone", name: "Pixel", scopes: ["chat"], caps: [] } as never;
    const res = await forwardControl(post("control/stop-agents", { confirm: true }), "control/stop-agents", device);
    expect(res.headers.get("x-aetheris-control")).toBe("brain");
    expect(await res.json()).toEqual({ via: "brain", method: "POST", body: '{"confirm":true}' });
    expect(seen.map((s) => [s.url, s.method, s.auth, s.body])).toEqual([
      [SERVICE + "control/stop-agents", "POST", "Bearer tok", '{"confirm":true}'],
      [BRAIN + "control/stop-agents", "POST", "Bearer tok", '{"confirm":true}'],
    ]);
    expect(seen[1].device).toBe("7");
  });

  it.each([404, 405, 500, 502, 504])("service %i: falls back to the brain (and frees the first body)", async (status) => {
    let cancelled = false;
    stub(() => new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode("<html>bad gateway")); }, cancel() { cancelled = true; } }), { status }));
    const res = await forwardControl(post("control/hold", { action: "resume" }), "control/hold");
    expect(res.status).toBe(200);
    expect(res.headers.get("x-aetheris-control")).toBe("brain");
    expect(((await res.json()) as { body: string }).body).toBe('{"action":"resume"}');
    expect(seen).toHaveLength(2);
    expect(cancelled).toBe(true);
  });

  it("GET control/health on a 404 (no token on the service) asks the brain with GET and no body", async () => {
    stub(() => Response.json({ error: "not found" }, { status: 404 }));
    const res = await forwardControl(get("control/health"), "control/health");
    expect(await res.json()).toEqual({ via: "brain", method: "GET", body: null });
  });

  it.each([
    [401, { error: "unauthorized" }],
    [409, { error: "This would stop 3 agents: a, b, c. Confirm to stop them all.", would_stop: ["a", "b", "c"] }],
    [422, { error: "action must be stop or resume" }],
    [503, { ok: false, path: "forced", error: "The brain didn't answer and the hold couldn't be cleared: x" }],
  ])("service %i is its real answer: passed on, never re-sent to the brain", async (status, body) => {
    stub(() => Response.json(body, { status }));
    const res = await forwardControl(post("control/stop-agents", {}), "control/stop-agents");
    expect(res.status).toBe(status);
    expect(await res.json()).toEqual(body);
    expect(res.headers.get("x-aetheris-control")).toBe("service");
    expect(seen).toHaveLength(1);
  });

  it("a POST that was sent and timed out is not sent again: 504, check status", async () => {
    vi.spyOn(AbortSignal, "timeout").mockImplementation(() => { const c = new AbortController(); setTimeout(() => c.abort(new DOMException("timeout", "TimeoutError")), 5); return c.signal; });
    stub((init) => new Promise((_, reject) => init.signal?.addEventListener("abort", () => reject(init.signal?.reason))));
    const res = await forwardControl(post("control/hold", { action: "stop" }), "control/hold");
    expect(res.status).toBe(504);
    expect(((await res.json()) as { error: string }).error).toMatch(/still working/);
    expect(seen.map((s) => s.url)).toEqual([SERVICE + "control/hold"]);
  });

  it("a health check that times out may ask the brain (a GET acts on nothing)", async () => {
    vi.spyOn(AbortSignal, "timeout").mockImplementation(() => { const c = new AbortController(); setTimeout(() => c.abort(new DOMException("timeout", "TimeoutError")), 5); return c.signal; });
    stub((init) => new Promise((_, reject) => init.signal?.addEventListener("abort", () => reject(init.signal?.reason))));
    const res = await forwardControl(get("control/health"), "control/health");
    expect(res.headers.get("x-aetheris-control")).toBe("brain");
    expect(seen).toHaveLength(2);
  });

  it("the client hanging up stops there: no brain request", async () => {
    const ac = new AbortController();
    stub((init) => new Promise((_, reject) => init.signal?.addEventListener("abort", () => reject(init.signal?.reason))));
    const req = new Request("http://x/api/a/control/hold", { method: "POST", body: '{"action":"stop"}', signal: ac.signal });
    const p = forwardControl(req, "control/hold");
    setTimeout(() => ac.abort(), 5);
    await p;
    expect(seen).toHaveLength(1);
  });

  it("no app token: 503 here, nothing sent", async () => {
    delete process.env.AETHERIS_APP_TOKEN;
    delete process.env.AETHERIS_APP_TOKEN_FILE;
    stub(() => Response.json({}));
    expect((await forwardControl(get("control/health"), "control/health")).status).toBe(503);
    expect(seen).toHaveLength(0);
  });

  it("AETHERIS_CONTROL_URL wins; the default is the API URL's host on 8788 (no port, a path, https)", async () => {
    process.env.AETHERIS_CONTROL_URL = "  http://ctl.internal:9000/  ";
    expect(controlUrl()).toBe("http://ctl.internal:9000");
    delete process.env.AETHERIS_CONTROL_URL;
    process.env.AETHERIS_API_URL = "http://aetheris";
    expect(controlUrl()).toBe("http://aetheris:8788");
    // A path on the API URL (a proxy prefix) is dropped: the control service serves /app/v1 at its root.
    process.env.AETHERIS_API_URL = "https://brain.example.test/aetheris/";
    expect(controlUrl()).toBe("https://brain.example.test:8788");
    process.env.AETHERIS_API_URL = "http://10.0.0.5:9999/x";
    expect(controlUrl()).toBe("http://10.0.0.5:8788");
    delete process.env.AETHERIS_API_URL;
    expect(controlUrl()).toBe("http://aetheris:8788");
    process.env.AETHERIS_API_URL = "not a url";
    expect(controlUrl()).toBe("http://aetheris:8788");
    process.env.AETHERIS_CONTROL_URL = "http://elsewhere:1";
    stub(() => Response.json({ ok: true }));
    await forwardControl(get("control/health"), "control/health");
    expect(seen[0].url).toBe("http://elsewhere:1/app/v1/control/health");
  });
});

describe("a stop that can't get through says so and retries (Ari, 2026-12-26)", () => {
  it("retries only what can't be a real answer", () => {
    expect([0, 502, 504].every(retryableStop)).toBe(true);
    expect([200, 401, 409, 422, 503].some(retryableStop)).toBe(false);
  });
  it("says it plainly", () => {
    expect(stopRetryText("stop", 0, 1)).toBe(`Stop Aetheris didn't get through (couldn't reach the server). Trying again in 5 s (attempt 2 of ${STOP_RETRIES})…`);
    expect(stopRetryText("stop-agents", 504, 3)).toContain("the control service didn't finish in time");
    expect(stopGaveUpText("stop")).toContain("did NOT get through");
    expect(stopGaveUpText("stop")).toContain("scripts/stop-aetheris");
  });
});
