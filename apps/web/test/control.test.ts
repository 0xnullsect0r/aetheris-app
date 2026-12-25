// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { afterEach, describe, expect, it, vi } from "vitest";
import { controlUrl, forwardControl, forwardRoute } from "@/lib/backend";
import { agentTitle, applyControlEvent, holdText, parseControl, runningAgents, stopAllText, stoppable, stopResult, waitingText } from "@/lib/control";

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

  it("gives up on a slow control service after the timeout and asks the orchestrator", async () => {
    process.env.AETHERIS_APP_TOKEN = "t";
    process.env.AETHERIS_API_URL = "http://aetheris:8787";
    vi.stubGlobal("fetch", async (u: string | URL, init: RequestInit) => {
      if (!String(u).includes(":8788")) return Response.json({ ok: true, via: "brain" });
      return new Promise((_, reject) => init.signal?.addEventListener("abort", () => reject(new DOMException("timeout", "TimeoutError"))));
    });
    vi.spyOn(AbortSignal, "timeout").mockImplementation(() => { const c = new AbortController(); setTimeout(() => c.abort(), 10); return c.signal; });
    const res = await forwardControl(stop(), "control/hold");
    expect(((await res.json()) as { via: string }).via).toBe("brain");
    vi.restoreAllMocks();
  });
});
