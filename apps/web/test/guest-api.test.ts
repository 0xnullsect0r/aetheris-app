// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
// A guest (and their AI) in their agents' threads (docs/guests.md, docs/guest-agent.md): routes, stream, push, MCP.
import { mkdtempSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const jar = vi.hoisted(() => ({ cookies: {} as Record<string, string> }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (name: string) => (jar.cookies[name] ? { name, value: jar.cookies[name] } : undefined) }),
  headers: async () => new Headers(),
}));

const cookieHeader = () => Object.entries(jar.cookies).map(([k, v]) => `${k}=${v}`).join("; ");
const req = (url: string, body?: unknown, headers: Record<string, string> = {}) =>
  new Request(`http://aetheris.test${url}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": "10.0.0.5", cookie: cookieHeader(), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const cookieOf = (res: Response, name: string) => new RegExp(`${name}=([^;]*)`).exec(res.headers.get("set-cookie") ?? "")?.[1];

// A stand-in orchestrator recording what the web sends it; `old`: one without the guest API (404).
const seen: { method: string; path: string; actor: unknown; body: unknown }[] = [];
const backend: { old: boolean; events: unknown[] | null; push: ((frame: string) => void) | null; message: unknown } = { old: false, events: null, push: null, message: null };
let server: Server;
beforeAll(async () => {
  server = createServer((r, s) => {
    let data = "";
    r.on("data", (c) => (data += c));
    r.on("end", () => {
      const a = r.headers["x-aetheris-actor"];
      seen.push({ method: r.method!, path: r.url!, actor: a ? JSON.parse(Buffer.from(String(a), "base64url").toString()) : null, body: data ? JSON.parse(data) : null });
      const json = (status: number, body: unknown) => {
        s.writeHead(status, { "content-type": "application/json" });
        s.end(JSON.stringify(body));
      };
      if (backend.old && r.url!.startsWith("/app/v1/guest")) return json(404, { error: "not found" });
      if (r.url === "/app/v1/guest/threads") {
        return json(200, { threads: [
          { id: "project:launcher", agent: "launcher", title: "Launcher", state: "working", history: "full", people: [{ address: "guest-a", kind: "person", name: "Guest A" }] },
          { id: "project:secret", agent: "secret", title: "Not theirs" },
        ] });
      }
      if (r.url!.includes("/events") && backend.events) return json(200, { events: backend.events, more: false });
      if (r.url!.includes("/messages") && r.method === "POST" && data.includes('"to":["nobody"]')) return json(422, { error: "to: unknown nobody (the agent, or people's addresses here: guest-a, guest-a-claude)" });
      if (r.url!.includes("/events")) {
        return json(200, { events: [
          { id: 5, ts: 1, thread: "project:launcher", agent: "launcher", kind: "message", data: { role: "assistant", text: "hi", sender_tag: "Launcher (agent)", actor: { type: "agent" }, internal: "x" } },
          { id: 6, ts: 2, thread: "project:launcher", kind: "tool_call", data: { name: "Bash" } },
        ], more: false });
      }
      if (r.url!.startsWith("/app/v1/guest/stream")) {
        // a live stream that stays open (until the client goes, or 6 s)
        s.writeHead(200, { "content-type": "text/event-stream" });
        s.write(": hi\n\n");
        backend.push = (f) => s.write(f);
        const t = setTimeout(() => s.end(), 6000);
        r.socket.on("close", () => { clearTimeout(t); backend.push = null; });
        return;
      }
      if (r.url === "/app/v1/threads") return json(200, { threads: [{ id: "project:infra", kind: "project", project: "infra", title: "Home Server" }] });
      if (r.url === "/app/v1/guest/messages/6" && backend.message) return json(200, backend.message);
      if (r.url === "/app/v1/guest/messages/5") return json(200, { agent: "launcher", event: { id: 5, ts: 1, thread: "project:launcher", agent: "launcher", kind: "message", data: { text: "hi", sender_tag: "Launcher (agent)" } } });
      if (r.url === "/app/v1/guest/messages/77") return json(200, { agent: "secret", event: { id: 77, ts: 1, thread: "project:secret", kind: "message", data: { text: "no" } } });
      json(r.method === "POST" ? 202 : 200, { ok: true, event_id: 9 });
    });
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  const a = server.address();
  process.env.AETHERIS_API_URL = `http://127.0.0.1:${typeof a === "object" && a ? a.port : 0}`;
  process.env.AETHERIS_APP_TOKEN = "test-app-token";
});
afterAll(() => server.close());

async function setup() {
  process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), "aetheris-guest-api-"));
  process.env.SECRET_KEY = "guest-api-test-secret-".padEnd(48, "x");
  process.env.PUBLIC_URL = "https://aetheris.example";
  (await import("@/lib/db")).resetDb();
  (await import("@/lib/ratelimit")).resetLimits();
  jar.cookies = {};
  seen.length = 0;
  backend.old = false;
  backend.events = null;
  backend.push = null;
  backend.message = null;
  const grants = await import("@/lib/grants");
  const guests = await import("@/lib/guests");
  const g = guests.createGuest("Guest A");
  grants.setGuestAgents(g.id, ["launcher", "docker-stack"]);
  const { token } = guests.issueInvite(g.id);
  const ok = await (await import("@/app/api/g/auth/invite/route")).POST(req("/api/g/auth/invite", { token, accept: true }));
  jar.cookies = { ae_guest: cookieOf(ok, "ae_guest")! };
  return { g, grants };
}

const post = async (agent: string, body: unknown, headers: Record<string, string> = {}) =>
  (await import("@/app/api/g/agents/[agent]/messages/route")).POST(req(`/api/g/agents/${agent}/messages`, body, headers), { params: Promise.resolve({ agent }) });
const events = async (agent: string, headers: Record<string, string> = {}) =>
  (await import("@/app/api/g/agents/[agent]/events/route")).GET(req(`/api/g/agents/${agent}/events?limit=50&evil=1`, undefined, headers), { params: Promise.resolve({ agent }) });

describe("a guest in their agents' threads", () => {
  beforeEach(setup);

  it("posts to a granted agent; the orchestrator's guest route is told who acts", async () => {
    const r = await post("launcher", { text: "How's the build?", client_id: "c1" });
    expect(r.status).toBe(202);
    const last = seen.at(-1)!;
    expect(last.path).toBe("/app/v1/guest/threads/launcher/messages");
    expect(last.actor).toMatchObject({ type: "guest", name: "Guest A" });
    expect(last.body).toEqual({ text: "How's the build?", client_id: "c1" });
  });

  it("`to`: people's addresses go to the orchestrator as they are; the old room targets are refused plainly", async () => {
    expect((await post("launcher", { text: "fyi", to: "sam, sam-claude" })).status).toBe(202);
    expect(seen.at(-1)!.body).toEqual({ text: "fyi", to: "sam, sam-claude" });
    expect((await post("launcher", { text: "fyi", to: ["sam"] })).status).toBe(202);
    expect(seen.at(-1)!.body).toEqual({ text: "fyi", to: ["sam"] });
    const n = seen.length;
    const room = await post("launcher", { text: "hi all", to: "room" });
    expect(room.status).toBe(422);
    expect((await room.json()).error).toBe("Rooms were removed: write to an agent in its own thread. Your agents: docker-stack, launcher.");
    expect((await post("launcher", { text: "x", to: Array(21).fill("sam") })).status).toBe(422);
    expect(seen.length).toBe(n);
  });

  it("an agent they aren't granted is 404, and nothing reaches the orchestrator", async () => {
    expect((await post("secret", { text: "hi" })).status).toBe(404);
    expect((await events("secret")).status).toBe(404);
    expect(seen.length).toBe(0);
  });

  it("history: only messages and notices of the agent thread, only known fields, only the allowed query keys", async () => {
    const body = await (await events("launcher")).json();
    expect(body.events).toEqual([{ id: 5, ts: 1, thread: "project:launcher", agent: "launcher", kind: "message", data: { role: "assistant", text: "hi", sender_tag: "Launcher (agent)", actor: { type: "agent" } } }]);
    expect(seen.at(-1)!.path).toBe("/app/v1/guest/threads/launcher/events?limit=50");
  });

  it("/api/g/me lists their agents from the orchestrator (only granted ones); an old orchestrator: by key, backend pending", async () => {
    const { GET } = await import("@/app/api/g/me/route");
    const me = await (await GET(req("/api/g/me"))).json();
    expect(me.backend).toBe("ok");
    expect(me.agents).toEqual([
      { project: "docker-stack", title: "docker-stack", state: "idle", history: "own", people: [] },
      { project: "launcher", title: "Launcher", state: "working", history: "full", people: [{ id: "guest-a", name: "Guest A" }] },
    ]);
    expect(me).not.toHaveProperty("groups");
    backend.old = true;
    const old = await (await GET(req("/api/g/me"))).json();
    expect(old.backend).toBe("pending");
    expect(old.agents.map((a: { project: string }) => a.project)).toEqual(["docker-stack", "launcher"]);
  });

  it("a person may post 30 messages in 10 minutes; the 31st is refused and audited", async () => {
    for (let i = 0; i < 30; i++) expect((await post("launcher", { text: `m${i}` })).status).toBe(202);
    expect((await post("launcher", { text: "one too many" })).status).toBe(429);
    const a = (await import("@/lib/db")).all<{ action: string; actor: string; group_id: string }>("SELECT action, actor, group_id FROM audit WHERE action = 'guest.rate_limited'");
    expect(a).toEqual([{ action: "guest.rate_limited", actor: expect.stringMatching(/^guest:\d+$/), group_id: "launcher" }]);
    const msgs = (await import("@/lib/db")).all<{ detail: string }>("SELECT detail FROM audit WHERE action = 'guest.message'");
    expect(msgs).toHaveLength(30);
    expect(msgs[0].detail).toBe("2 chars to launcher"); // the length, never the text
  });

  it("an agent token posts as its own sender, only to its agents, and never reaches the owner's API", async () => {
    const { g, grants } = await import("@/lib/grants").then(async (m) => ({ grants: m, g: (await import("@/lib/guests")).listGuests()[0] }));
    const { token } = grants.createToken(g.id, "Guest A's Claude", ["docker-stack"]);
    jar.cookies = {};
    const auth = { authorization: `Bearer ${token}` };
    expect((await post("docker-stack", { text: "status?" }, auth)).status).toBe(202);
    expect(seen.at(-1)!.actor).toMatchObject({ type: "guest_agent", name: "Guest A's Claude", guest_id: String(g.id) });
    expect((await post("launcher", { text: "status?" }, auth)).status).toBe(404);
    const a = await (await import("@/app/api/a/[...path]/route")).GET(req("/api/a/threads", undefined, auth), { params: Promise.resolve({ path: ["threads"] }) });
    expect(a.status).toBe(401);
  });

  it("an agent token signs with its own agent's name, next to the token's; a person can't sign; the body never carries it", async () => {
    const { g, grants } = await import("@/lib/grants").then(async (m) => ({ grants: m, g: (await import("@/lib/guests")).listGuests()[0] }));
    const { token } = grants.createToken(g.id, "Guest A's Claude", null);
    const cookie = jar.cookies;
    jar.cookies = {};
    const auth = { authorization: `Bearer ${token}` };
    expect((await post("launcher", { text: "status?", sign: "  Report   helper " }, auth)).status).toBe(202);
    expect(seen.at(-1)!.actor).toEqual({ type: "guest_agent", id: expect.any(String), name: "Guest A's Claude", guest_id: String(g.id), sign: "Report helper" });
    expect(seen.at(-1)!.body).toEqual({ text: "status?" });
    expect((await post("launcher", { text: "x", sign: "y".repeat(61) }, auth)).status).toBe(422);
    expect((await post("launcher", { text: "no sign" }, auth)).status).toBe(202);
    expect(seen.at(-1)!.actor).not.toHaveProperty("sign");
    jar.cookies = cookie;
    expect((await post("launcher", { text: "x", sign: "Ari" })).status).toBe(202);
    expect(seen.at(-1)!.actor).toEqual({ type: "guest", id: String(g.id), name: "Guest A" });
  });

  it("attachments come through the orchestrator's guest route, never the owner's", async () => {
    const r = await (await import("@/app/api/g/files/[att]/route")).GET(req("/api/g/files/att_0123456789abcdef"), { params: Promise.resolve({ att: "att_0123456789abcdef" }) });
    expect(r.status).toBe(200);
    expect(seen.at(-1)).toMatchObject({ path: "/app/v1/guest/attachments/att_0123456789abcdef", actor: { type: "guest" } });
    expect(r.headers.get("content-disposition")).toBe("attachment");
  });

  it("old room links go to the agent's thread", async () => {
    const page = (await import("@/app/(guest)/g/(chat)/[agent]/[sub]/page")).default;
    await expect(page({ params: Promise.resolve({ sub: "launcher" }) })).rejects.toThrow(/NEXT_REDIRECT/);
  });
});

describe("the guest stream filter", () => {
  it("passes only the caller's agent threads, only message/notice/working, and strips anything internal", async () => {
    const { filterEvent, parseFrames } = await import("@/lib/guest-stream");
    const mine = new Set(["launcher"]);
    expect(filterEvent({ id: 1, thread: "project:secret", kind: "message", data: { text: "x" } }, mine)).toBeNull();
    expect(filterEvent({ id: 2, thread: "group:dad", kind: "message", data: { text: "x" } }, mine)).toBeNull();
    expect(filterEvent({ id: 3, thread: "main", kind: "message", data: { text: "x" } }, mine)).toBeNull();
    expect(filterEvent({ id: 4, thread: "project:launcher", kind: "tool_call", data: { name: "Bash" } }, mine)).toBeNull();
    expect(filterEvent({ id: 5, thread: "project:launcher", kind: "thinking", data: { text: "x" } }, mine)).toBeNull();
    const ok = filterEvent({ id: 6, ts: 1, thread: "project:launcher", kind: "message", data: { role: "user", text: "hi", sender_tag: "Ari", secret: "no" } }, mine)!;
    expect(ok).toContain("id: 6\nevent: message\n");
    expect(JSON.parse(ok.split("data: ")[1])).toEqual({ id: 6, ts: 1, thread: "project:launcher", agent: "launcher", kind: "message", data: { role: "user", text: "hi", sender_tag: "Ari" } });
    const w = filterEvent({ ts: 2, thread: "project:launcher", agent: "launcher", kind: "working", data: { working: true } }, mine)!;
    expect(JSON.parse(w.split("data: ")[1]).data).toEqual({ working: true });
    expect(filterEvent({ id: 9, ts: 1, thread: "main", kind: "reset", data: {} }, mine)).toBe("event: reset\ndata: {}\n\n");
    const p = parseFrames(": ping\n\nid: 7\nevent: message\ndata: {\"a\":1}\n\nid: 8\nevent: mess");
    expect(p.frames).toEqual([{ id: "7", event: "message", data: '{"a":1}' }]);
    expect(p.rest).toBe("id: 8\nevent: mess");
  });

  it("the scrub keeps the addressees' display names (to_names) and whether it's the guest's own", async () => {
    const { scrub } = await import("@/lib/guest-api");
    const e = scrub({ id: 1, ts: 1, thread: "project:launcher", kind: "message", data: { text: "ready?", addresses: ["guest-a", "guest-a-claude"], to_names: ["Guest A", "Guest A's Claude"], sender_tag: "Launcher (agent)", mine: true, internal: 1 } })!;
    expect(e.data).toEqual({ text: "ready?", addresses: ["guest-a", "guest-a-claude"], to_names: ["Guest A", "Guest A's Claude"], sender_tag: "Launcher (agent)", mine: true });
  });
});

describe("guests' Web Push", () => {
  beforeEach(setup);

  it("the orchestrator's guest_notify reaches the guests it names that still have the agent", async () => {
    const { guestNotification } = await import("@/lib/guest-push");
    const g = (await import("@/lib/guests")).listGuests()[0];
    const n = guestNotification({ thread: "guests", kind: "guest_notify", data: { guest_ids: [String(g.id), "999"], agent: "launcher", title: "Launcher", event_id: 41, sender_tag: "Launcher (agent)", preview: "**Build** is green" } });
    expect(n).toEqual({ guests: [g.id], event: 41, payload: { title: "Launcher", body: "Launcher: Build is green", url: "/g/launcher", tag: "agent-launcher" } });
    expect(guestNotification({ thread: "guests", kind: "guest_notify", data: { guest_ids: [String(g.id)], agent: "secret", event_id: 42 } })).toBeNull();
    expect(guestNotification({ id: 3, thread: "project:launcher", kind: "message", data: { text: "hi", actor: { type: "agent" } } })).toBeNull();
  });

  it("a guest subscribes; an agent token can't", async () => {
    const { POST, GET } = await import("@/app/api/g/push/route");
    expect((await GET(req("/api/g/push"))).status).toBe(200);
    const sub = { endpoint: "https://push.example/abc", keys: { p256dh: "BPk", auth: "au" } };
    expect((await POST(req("/api/g/push", { action: "subscribe", subscription: sub }))).status).toBe(200);
    expect((await import("@/lib/db")).all("SELECT endpoint FROM guest_push")).toEqual([{ endpoint: "https://push.example/abc" }]);
    const { listGuests } = await import("@/lib/guests");
    const { token } = (await import("@/lib/grants")).createToken(listGuests()[0].id, "Bot", null);
    jar.cookies = {};
    expect((await GET(req("/api/g/push", undefined, { authorization: `Bearer ${token}` }))).status).toBe(401);
  });
});

describe("owner push for guest alerts", () => {
  it("a group_alert notice marked push reaches the owner's phones; other notices don't", async () => {
    const { classify } = await import("@/lib/push");
    expect(classify({ id: 9, ts: 1, thread: "main", kind: "notice", data: { text: "Guest A asks to push in Launcher", source: "group_alert", push: true } }))
      .toEqual({ v: 1, kind: "message", thread: "main", title: "Aetheris · guests", body: "Guest A asks to push in Launcher", event_id: 9 });
    expect(classify({ id: 10, ts: 1, thread: "main", kind: "notice", data: { text: "x", level: "info" } })).toBeNull();
  });
});

describe("a guest's own Claude token", () => {
  beforeEach(setup);

  it("create (shown once, with the command), rotate (old one dies), revoke; at most 3; audited; not for tokens", async () => {
    const { GET, POST } = await import("@/app/api/g/tokens/route");
    const { tokenFromRequest } = await import("@/lib/grants");
    const works = (t: string) => !!tokenFromRequest(new Request("http://x/api/g/me", { headers: { authorization: `Bearer ${t}` } }));
    const r = await (await POST(req("/api/g/tokens", { action: "create" }))).json();
    expect(r.token).toMatch(/^agt_/);
    expect(r.command).toBe(`claude mcp add --transport http aetheris https://aetheris.example/api/g/mcp --header "Authorization: Bearer ${r.token}"`);
    expect(r.row.name).toBe("Guest A's Claude");
    expect(works(r.token)).toBe(true);
    const list = await (await GET(req("/api/g/tokens"))).json();
    expect(JSON.stringify(list)).not.toContain(r.token); // shown once only
    const rot = await (await POST(req("/api/g/tokens", { action: "rotate", id: r.row.id }))).json();
    expect(works(r.token)).toBe(false);
    expect(works(rot.token)).toBe(true);
    expect(rot.command).toContain(rot.token);
    await POST(req("/api/g/tokens", { action: "create" }));
    await POST(req("/api/g/tokens", { action: "create" }));
    expect((await POST(req("/api/g/tokens", { action: "create" }))).status).toBe(409);
    expect((await POST(req("/api/g/tokens", { action: "revoke", id: rot.row.id }))).status).toBe(200);
    expect(works(rot.token)).toBe(false);
    // someone else's token id: 404; an agent token can't manage tokens
    expect((await POST(req("/api/g/tokens", { action: "revoke", id: 999 }))).status).toBe(404);
    const other = (await import("@/lib/grants")).listTokens().find((t) => t.status === "active")!;
    const auth = { authorization: `Bearer ${(await (await POST(req("/api/g/tokens", { action: "create" }))).json()).token}` };
    jar.cookies = {};
    expect((await GET(req("/api/g/tokens", undefined, auth))).status).toBe(401);
    expect((await POST(req("/api/g/tokens", { action: "revoke", id: other.id }, auth))).status).toBe(401);
    const log = (await import("@/lib/db")).all<{ action: string; actor: string }>("SELECT action, actor FROM audit WHERE action LIKE 'guest.token_%' ORDER BY id");
    expect(log.map((l) => l.action)).toEqual(["guest.token_created_self", "guest.token_rotated_self", "guest.token_created_self", "guest.token_created_self", "guest.token_revoked_self", "guest.token_created_self"]);
    expect(log.every((l) => /^guest:\d+$/.test(l.actor))).toBe(true);
  });
});

describe("the MCP server for a guest's AI", () => {
  beforeEach(setup);

  /** One JSON-RPC call to /api/g/mcp (stateless: each request is its own server). */
  async function rpc(token: string, method: string, params: Record<string, unknown> = {}) {
    const { POST } = await import("@/app/api/g/mcp/route");
    const r = await POST(new Request("http://aetheris.test/api/g/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${token}`, "x-forwarded-for": "10.0.0.5" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    }));
    return { status: r.status, body: (await r.json().catch(() => null)) as { result?: { tools?: { name: string; description: string }[]; content?: { text: string }[]; isError?: boolean } } | null };
  }
  const tool = async (token: string, name: string, args: Record<string, unknown> = {}) => {
    const r = await rpc(token, "tools/call", { name, arguments: args });
    const text = r.body?.result?.content?.[0]?.text ?? "";
    return { error: !!r.body?.result?.isError, text, json: (() => { try { return JSON.parse(text); } catch { return null; } })() };
  };

  it("keeps the tool names, talks about agents (not rooms), and works against agent threads", async () => {
    const { g, grants } = await import("@/lib/grants").then(async (m) => ({ grants: m, g: (await import("@/lib/guests")).listGuests()[0] }));
    const { token } = grants.createToken(g.id, "Guest A's Claude", null);
    const list = await rpc(token, "tools/list");
    expect(list.status).toBe(200);
    const tools = list.body!.result!.tools!;
    expect(tools.map((t) => t.name).sort()).toEqual(["list_groups", "list_threads", "post_message", "read_message", "read_messages", "wait_for_messages"]);
    for (const t of tools) expect(t.description).not.toMatch(/\broom\b|shared room/i);
    const agents = await tool(token, "list_groups");
    expect(agents.json.agents).toEqual([
      { agent: "docker-stack", title: "docker-stack", state: "idle", history: "own" },
      { agent: "launcher", title: "Launcher", state: "working", history: "full" },
    ]);
    expect(agents.json.addresses.map((a: { address: string }) => a.address)).toEqual(["guest-a", "guest-a-claude"]);
    // post: `agent` names the agent; an old `group` argument is ignored
    const sent = await tool(token, "post_message", { group: "old-room", agent: "launcher", text: "Any news?", sign: "Helper" });
    expect(sent.json).toMatchObject({ ok: true, agent: "launcher", event_id: 9 });
    expect(seen.at(-1)).toMatchObject({ path: "/app/v1/guest/threads/launcher/messages", actor: { type: "guest_agent", sign: "Helper" }, body: { text: "Any news?" } });
    expect((seen.at(-1)!.body as Record<string, unknown>).to).toBeUndefined();
    // the old form: `to` naming one of its agents means that agent
    expect((await tool(token, "post_message", { to: "docker-stack", text: "Old form" })).json).toMatchObject({ ok: true, agent: "docker-stack" });
    expect(seen.at(-1)).toMatchObject({ path: "/app/v1/guest/threads/docker-stack/messages", body: { text: "Old form" } });
    // `to` with an agent: people's addresses, passed through
    expect((await tool(token, "post_message", { agent: "launcher", to: "guest-a, guest-a-claude", text: "Note" })).json).toMatchObject({ ok: true, to: ["guest-a", "guest-a-claude"] });
    expect(seen.at(-1)!.body).toEqual({ text: "Note", to: ["guest-a", "guest-a-claude"] });
    // rooms: "room"/"aetheris", an unknown agent or old room id, a `to` nobody knows
    const ROOMS = "Rooms were removed: write to an agent in its own thread. Your agents: docker-stack, launcher.";
    for (const args of [{ to: "room" }, { agent: "launcher", to: "aetheris" }, { agent: "old-room" }]) {
      const r = await tool(token, "post_message", { ...args, text: "x" });
      expect(r).toMatchObject({ error: true, text: ROOMS });
    }
    expect((await tool(token, "post_message", { to: "old-room", text: "x" })).text).toContain(ROOMS);
    expect((await tool(token, "post_message", { agent: "launcher", to: "nobody", text: "x" })).text).toBe(`Not an address in launcher's thread: nobody. Addresses there: guest-a, guest-a-claude. ${ROOMS}`);
    // another agent's key in `to` is not a way around the token's agents
    expect((await tool(token, "post_message", { agent: "launcher", to: "infra", text: "x" })).error).toBe(true);
    expect((await tool(token, "read_messages", { agent: "old-room" })).text).toBe(ROOMS);
    expect((await tool(token, "wait_for_messages", { agent: "old-room", after_id: 1 })).text).toBe(ROOMS);
    expect((await tool(token, "post_message", { text: "to whom?" })).text).toContain("Say which agent");
    const read = await tool(token, "read_messages", { agent: "launcher", after_id: 4 });
    expect(read.json).toEqual([expect.objectContaining({ id: 5, agent: "launcher", from: "Launcher (agent)", text: "hi" })]);
    expect(seen.at(-1)!.path).toBe("/app/v1/guest/threads/launcher/events?after=4&limit=50");
    const one = await tool(token, "read_message", { message_id: 5 });
    expect(one.json).toMatchObject({ agent: "launcher", message: { id: 5, text: "hi" } });
    expect((await tool(token, "read_message", { message_id: 77 })).error).toBe(true); // not one of its agents
    // a token limited to one agent uses it without naming it; revoking ends every tool
    const one2 = grants.createToken(g.id, "Narrow", ["docker-stack"]);
    expect((await tool(one2.token, "post_message", { text: "hi" })).json).toMatchObject({ agent: "docker-stack" });
    grants.revokeToken(one2.row.id);
    expect((await rpc(one2.token, "tools/list")).status).toBe(401);
  });

  it("wait_for_messages skips the person's and the token's own posts (`mine`), returning only others'", async () => {
    const { g, grants } = await import("@/lib/grants").then(async (m) => ({ grants: m, g: (await import("@/lib/guests")).listGuests()[0] }));
    const { token, row } = grants.createToken(g.id, "Guest A's Claude", null);
    const ev = (id: number, data: Record<string, unknown>) => ({ id, ts: id, thread: "project:launcher", agent: "launcher", kind: "message", data: { role: "user", text: `m${id}`, ...data } });
    backend.events = [
      ev(10, { mine: true, actor: { type: "guest", id: String(g.id) } }),                // the person
      ev(11, { mine: true, actor: { type: "guest_agent", id: "999" } }),                 // another of the guest's tokens
      ev(12, { actor: { type: "guest_agent", id: String(row.id) } }),                    // this token
      ev(13, { role: "assistant", sender_tag: "Launcher (agent)", actor: { type: "agent" } }),
    ];
    const w = await tool(token, "wait_for_messages", { agent: "launcher", after_id: 9, timeout_s: 1 });
    expect(w.json.map((m: { id: number }) => m.id)).toEqual([13]);
    backend.events = [ev(20, { mine: true })];
    expect((await tool(token, "wait_for_messages", { agent: "launcher", after_id: 19, timeout_s: 1 })).json).toEqual([]);
  });

  it("/api/g/me tells the guest their own addresses", async () => {
    const me = await (await (await import("@/app/api/g/me/route")).GET(req("/api/g/me"))).json();
    expect(me.guest.addresses).toEqual([{ id: "guest-a", kind: "person", name: "Guest A" }, { id: "guest-a-claude", kind: "ai", name: "Guest A's Claude" }]);
  });
});

describe("security review fixes (2026-12-25)", () => {
  beforeEach(setup);

  it("token names: the port of check_sign refuses the owner, the instance, role words, agents, people and look-alikes", async () => {
    const { tokenNameProblem } = await import("@/lib/grants");
    const ctx = { reserved: ["Ari Cummings", "Aetheris"], agents: ["launcher", "Home Server"], others: ["Sam", "sam-claude", "Sam's Claude", "Bot"] };
    for (const ok of ["Report helper", "Guest A's Claude", "Sam's helper", "Bot 2", "  Spaced   out  "]) expect(tokenNameProblem(ok, ctx)).toBeNull();
    for (const bad of ["Ari Cummings", "ari-cummings bot", "Aetheris", "the owner", "Admin", "System notice", "Launcher", "home server helper",
      "Sam", "SAM", "sam claude", "Sam's Claude", "bot", "Launcher (agent)", "Sam · AI", "Аri", "", "   ", "...", "x".repeat(61)])
      expect(tokenNameProblem(bad, ctx), bad).not.toBeNull();
  });

  it("a guest can't create a token named like the owner, an agent or another guest (422)", async () => {
    await (await import("@/lib/owner")).createOwner("Ari Cummings", "correct horse battery staple");
    const guests = await import("@/lib/guests");
    const grants = await import("@/lib/grants");
    const sam = guests.createGuest("Sam");
    const { POST } = await import("@/app/api/g/tokens/route");
    for (const name of ["Ari Cummings", "Aetheris", "Launcher", "docker-stack", "Home Server", "Sam", "sam-claude", "Sam's Claude", "Guest A", "Bob (agent)"]) {
      const r = await POST(req("/api/g/tokens", { action: "create", name }));
      expect(r.status, name).toBe(422);
      expect((await r.json()).error).toMatch(/token's name|Token name/);
    }
    expect(grants.listTokens()).toHaveLength(0);
    (await import("@/lib/ratelimit")).resetLimits(); // refused names count against the 10 a day too
    const ok = await POST(req("/api/g/tokens", { action: "create", name: "  Report   helper " }));
    expect(ok.status).toBe(200);
    expect((await ok.json()).row.name).toBe("Report helper");
    // another guest's token name is someone else
    const theirs = grants.createToken(sam.id, "Sam bot", null);
    expect((await POST(req("/api/g/tokens", { action: "create", name: "sam bot" }))).status).toBe(422);
    // a name from before the check: rotation refuses it (422), revoking still works
    const old = grants.createToken(guests.listGuests()[0].id, "Ari Cummings", null);
    expect((await POST(req("/api/g/tokens", { action: "rotate", id: old.row.id }))).status).toBe(422);
    expect(grants.getToken(old.row.id)!.status).toBe("active");
    expect((await POST(req("/api/g/tokens", { action: "revoke", id: old.row.id }))).status).toBe(200);
    // their own tokens' names aren't "someone else" to them
    expect(grants.tokenNameError(sam.id, theirs.row.name)).toBeNull();
  });

  it("an agent token's posts count against its guest's daily limit (rotating doesn't reset it)", async () => {
    const { kvSet } = await import("@/lib/db");
    kvSet("guests.msgPerDay", "5");
    const { g, grants } = { g: (await import("@/lib/guests")).listGuests()[0], grants: await import("@/lib/grants") };
    let t = grants.createToken(g.id, "Guest A's Claude", null);
    jar.cookies = {};
    for (let i = 0; i < 3; i++) expect((await post("launcher", { text: `t${i}` }, { authorization: `Bearer ${t.token}` })).status).toBe(202);
    t = grants.rotateToken(t.row.id);
    for (let i = 0; i < 2; i++) expect((await post("launcher", { text: `r${i}` }, { authorization: `Bearer ${t.token}` })).status).toBe(202);
    expect((await post("launcher", { text: "sixth" }, { authorization: `Bearer ${t.token}` })).status).toBe(429);
    const fresh = grants.createToken(g.id, "Another", null);
    expect((await post("launcher", { text: "new token" }, { authorization: `Bearer ${fresh.token}` })).status).toBe(429);
  });

  it("wait_for_messages counts one read per call, however many times it polls", async () => {
    const { g, grants } = { g: (await import("@/lib/guests")).listGuests()[0], grants: await import("@/lib/grants") };
    const { token, row } = grants.createToken(g.id, "Guest A's Claude", null);
    backend.events = [];
    const { POST } = await import("@/app/api/g/mcp/route");
    const r = await POST(new Request("http://aetheris.test/api/g/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${token}` },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "wait_for_messages", arguments: { agent: "launcher", after_id: 1, timeout_s: 4 } } }),
    }));
    expect(r.status).toBe(200);
    expect(seen.filter((x) => x.path.includes("/events")).length).toBeGreaterThan(1); // it polled
    const slot = globalThis.__aethLimits!.get(`tread:${row.id}`)!;
    expect(slot.n).toBe(1);
  }, 10_000);

  it("signing out ends the guest's running stream", async () => {
    const { GET } = await import("@/app/api/g/stream/route");
    const res = await GET(req("/api/g/stream"));
    expect(res.status).toBe(200);
    const reader = res.body!.getReader();
    expect(new TextDecoder().decode((await reader.read()).value)).toContain(": connected");
    await (await import("@/app/api/g/auth/logout/route")).POST(req("/api/g/auth/logout", {}));
    const t0 = Date.now();
    for (;;) if ((await reader.read()).done) break;
    expect(Date.now() - t0).toBeLessThan(4000); // the recheck (2 s), not the backend's own end (6 s)
  }, 10_000);

  it("stillActive: a signed-out session (revoked jti) is no longer active", async () => {
    const guests = await import("@/lib/guests");
    const g = guests.listGuests()[0];
    expect(guests.stillActive(g.id, g.session_gen, "jti-1")).toBe(true);
    guests.endGuestSession({ guest: g, jti: "jti-1", iat: 0, exp: 9_999_999_999 });
    expect(guests.stillActive(g.id, g.session_gen, "jti-1")).toBe(false);
    expect(guests.stillActive(g.id, g.session_gen, "jti-2")).toBe(true);
  });
});

describe("hardening (2026-12-27)", () => {
  beforeEach(setup);

  const ev = (id: number, agent: string, extra: Record<string, unknown> = {}) => ({ id, ts: id, thread: `project:${agent}`, agent, kind: "message", data: { text: `m${id}` }, ...extra });
  const frame = (e: unknown) => `data: ${JSON.stringify(e)}\n\n`;
  async function until(f: () => boolean) {
    for (let i = 0; i < 100 && !f(); i++) await new Promise((ok) => setTimeout(ok, 20));
  }

  it("scrub: an event whose agent isn't its thread's (or a nested thread) is dropped, so no filter on agent passes it", async () => {
    const { scrub } = await import("@/lib/guest-api");
    const { filterEvent } = await import("@/lib/guest-stream");
    const spoof = { id: 1, ts: 1, thread: "project:secret", agent: "launcher", kind: "message", data: { text: "x" } };
    expect(scrub(spoof)).toBeNull();
    expect(filterEvent(spoof, new Set(["launcher"]))).toBeNull();
    expect(scrub({ id: 2, ts: 1, thread: "project:launcher/sub", kind: "message", data: {} })).toBeNull();
    expect(scrub({ id: 3, ts: 1, thread: "project:", kind: "message", data: {} })).toBeNull();
    expect(scrub({ id: 4, ts: 1, thread: "project:launcher", kind: "message", data: {} })?.agent).toBe("launcher");
  });

  it("history: events of another thread in the orchestrator's answer are dropped", async () => {
    backend.events = [ev(5, "launcher"), ev(6, "secret"), { ...ev(7, "secret"), agent: "launcher" }, ev(8, "docker-stack")];
    const body = await (await events("launcher")).json();
    expect(body.events.map((e: { id: number }) => e.id)).toEqual([5]);
  });

  it("read_message: a message whose thread isn't the agent the orchestrator named is not found", async () => {
    const { messageById } = await import("@/lib/guest-api");
    const { guestCaller } = await import("@/lib/guest-auth");
    const c = await guestCaller(req("/api/g/me"));
    if (c instanceof Response) throw new Error("not a guest");
    backend.message = { agent: "launcher", event: ev(6, "secret") };
    expect(await messageById(c, 6)).toBeNull();
    backend.message = { agent: "launcher", event: ev(6, "launcher") };
    expect((await messageById(c, 6))?.event.id).toBe(6);
  });

  it("resume: the newer of ?after and Last-Event-ID (a browser reconnects to the same URL with a newer Last-Event-ID)", async () => {
    const { resumeId } = await import("@/lib/guest-api");
    expect(resumeId("5", "20")).toBe("20");
    expect(resumeId("30", "20")).toBe("30");
    expect(resumeId(null, "7")).toBe("7");
    expect(resumeId("x", "1; DROP")).toBeNull();
    expect(resumeId(null, null)).toBeNull();
    const { GET } = await import("@/app/api/g/stream/route");
    const res = await GET(req("/api/g/stream?after=5", undefined, { "last-event-id": "20" }));
    await until(() => !!backend.push);
    expect(seen.find((x) => x.path.startsWith("/app/v1/guest/stream"))?.path).toBe("/app/v1/guest/stream?since=20");
    await res.body!.cancel();
  }, 10_000);

  it("a grant removed mid-stream: that agent's events stop at once, the others still come", async () => {
    const { g, grants } = await setupGrants();
    const { GET } = await import("@/app/api/g/stream/route");
    const res = await GET(req("/api/g/stream"));
    const reader = res.body!.getReader();
    const dec = new TextDecoder();
    let got = "";
    const read = async (want: string) => {
      while (!got.includes(want)) got += dec.decode((await reader.read()).value);
    };
    await until(() => !!backend.push);
    backend.push!(frame(ev(1, "launcher")));
    await read('"id":1');
    grants.setGuestAgents(g.id, ["docker-stack"]);
    backend.push!(frame(ev(2, "launcher")) + frame(ev(3, "docker-stack")));
    await read('"id":3');
    expect(got).not.toContain('"id":2');
    await reader.cancel();
  }, 10_000);

  async function setupGrants() {
    const grants = await import("@/lib/grants");
    const g = (await import("@/lib/guests")).listGuests()[0];
    return { g, grants };
  }
});
