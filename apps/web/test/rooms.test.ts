// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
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

// A stand-in backend recording what the web sends it.
const seen: { method: string; path: string; actor: unknown; body: unknown }[] = [];
let server: Server;
beforeAll(async () => {
  server = createServer((r, s) => {
    let data = "";
    r.on("data", (c) => (data += c));
    r.on("end", () => {
      const a = r.headers["x-aetheris-actor"];
      seen.push({ method: r.method!, path: r.url!, actor: a ? JSON.parse(Buffer.from(String(a), "base64url").toString()) : null, body: data ? JSON.parse(data) : null });
      s.writeHead(r.method === "POST" ? 202 : 200, { "content-type": "application/json" });
      if (r.url?.includes("/events")) {
        return s.end(JSON.stringify({ events: [
          { id: 5, ts: 1, thread: "group:dad", kind: "message", data: { role: "assistant", text: "hi", sender_tag: "Launcher (agent)", actor: { type: "agent" }, internal: "x" } },
          { id: 6, ts: 2, thread: "group:dad", kind: "tool_call", data: { name: "Bash" } },
        ], more: false }));
      }
      s.end('{"ok":true,"event_id":9}');
    });
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  const a = server.address();
  process.env.AETHERIS_API_URL = `http://127.0.0.1:${typeof a === "object" && a ? a.port : 0}`;
  process.env.AETHERIS_APP_TOKEN = "test-app-token";
});
afterAll(() => server.close());

async function setup() {
  process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), "aetheris-rooms-"));
  process.env.SECRET_KEY = "rooms-test-secret-".padEnd(48, "x");
  process.env.PUBLIC_URL = "https://aetheris.example";
  (await import("@/lib/db")).resetDb();
  (await import("@/lib/ratelimit")).resetLimits();
  jar.cookies = {};
  seen.length = 0;
  const groups = await import("@/lib/groups");
  const guests = await import("@/lib/guests");
  groups.createGroup("Dad", "dad");
  groups.setAgents("dad", ["launcher", "docker-stack"]);
  groups.createGroup("LGI", "lgi");
  const g = guests.createGuest("Guest A");
  groups.setGuestGroups(g.id, ["dad"]);
  const { token } = guests.issueInvite(g.id);
  const ok = await (await import("@/app/api/g/auth/invite/route")).POST(req("/api/g/auth/invite", { token, accept: true }));
  jar.cookies = { ae_guest: cookieOf(ok, "ae_guest")! };
  return { g, groups };
}

const post = async (gid: string, body: unknown, headers: Record<string, string> = {}) =>
  (await import("@/app/api/g/groups/[gid]/messages/route")).POST(req(`/api/g/groups/${gid}/messages`, body, headers), { params: Promise.resolve({ gid }) });
const events = async (gid: string, headers: Record<string, string> = {}) =>
  (await import("@/app/api/g/groups/[gid]/events/route")).GET(req(`/api/g/groups/${gid}/events?limit=50&evil=1`, undefined, headers), { params: Promise.resolve({ gid }) });

describe("guest rooms", () => {
  beforeEach(setup);

  it("a member posts; the backend is told who acts; `to` must be one of the group's agents, aetheris or room", async () => {
    const r = await post("dad", { text: "Launcher, how's the build?", client_id: "c1" });
    expect(r.status).toBe(202);
    const last = seen.at(-1)!;
    expect(last.path).toBe("/app/v1/groups/dad/messages");
    expect(last.actor).toMatchObject({ type: "guest", name: "Guest A" });
    expect(last.body).toEqual({ text: "Launcher, how's the build?", client_id: "c1" });
    expect((await post("dad", { text: "x", to: "infra" })).status).toBe(422);
    expect((await post("dad", { text: "x", to: "aetheris" })).status).toBe(202);
    expect((await post("dad", { text: "x", to: "room" })).status).toBe(202);
  });

  it("another group, or one that doesn't exist, is 404 (nothing leaks)", async () => {
    expect((await post("lgi", { text: "hi" })).status).toBe(404);
    expect((await post("nope", { text: "hi" })).status).toBe(404);
    expect((await events("lgi")).status).toBe(404);
    expect(seen.length).toBe(0);
  });

  it("history: only messages and notices, only known fields, only the allowed query keys", async () => {
    const r = await events("dad");
    const body = await r.json();
    expect(body.events).toEqual([{ id: 5, ts: 1, thread: "group:dad", kind: "message", data: { role: "assistant", text: "hi", sender_tag: "Launcher (agent)", actor: { type: "agent" } } }]);
    expect(seen.at(-1)!.path).toBe("/app/v1/groups/dad/events?limit=50");
  });

  it("a person may post 30 messages in 10 minutes; the 31st is refused and audited", async () => {
    for (let i = 0; i < 30; i++) expect((await post("dad", { text: `m${i}` })).status).toBe(202);
    expect((await post("dad", { text: "one too many" })).status).toBe(429);
    const a = (await import("@/lib/db")).all<{ action: string; actor: string; group_id: string }>("SELECT action, actor, group_id FROM audit WHERE action = 'guest.rate_limited'");
    expect(a).toEqual([{ action: "guest.rate_limited", actor: expect.stringMatching(/^guest:\d+$/), group_id: "dad" }]);
    const msgs = (await import("@/lib/db")).all<{ detail: string }>("SELECT detail FROM audit WHERE action = 'guest.message'");
    expect(msgs).toHaveLength(30);
    expect(msgs[0].detail).toBe("2 chars"); // the length, never the text
  });

  it("an agent token posts as its own sender, only in its groups, and never reaches the owner's API", async () => {
    const { g, groups } = await import("@/lib/groups").then(async (m) => ({ groups: m, g: (await import("@/lib/guests")).listGuests()[0] }));
    groups.setGuestGroups(g.id, ["dad", "lgi"]);
    const { token } = groups.createToken(g.id, "Guest A's Claude", ["lgi"]);
    jar.cookies = {};
    const auth = { authorization: `Bearer ${token}` };
    expect((await post("lgi", { text: "status?" }, auth)).status).toBe(202);
    expect(seen.at(-1)!.actor).toMatchObject({ type: "guest_agent", name: "Guest A's Claude", guest_id: String(g.id) });
    expect((await post("dad", { text: "status?" }, auth)).status).toBe(404);
    const a = await (await import("@/app/api/a/[...path]/route")).GET(req("/api/a/threads", undefined, auth), { params: Promise.resolve({ path: ["threads"] }) });
    expect(a.status).toBe(401);
  });

  it("an agent token signs with its own agent's name, next to the token's; a person can't sign; the body never carries it", async () => {
    const { g, groups } = await import("@/lib/groups").then(async (m) => ({ groups: m, g: (await import("@/lib/guests")).listGuests()[0] }));
    const { token } = groups.createToken(g.id, "Guest A's Claude", ["dad"]);
    const cookie = jar.cookies;
    jar.cookies = {};
    const auth = { authorization: `Bearer ${token}` };
    expect((await post("dad", { text: "status?", to: "room", sign: "  Report   helper " }, auth)).status).toBe(202);
    expect(seen.at(-1)!.actor).toEqual({ type: "guest_agent", id: expect.any(String), name: "Guest A's Claude", guest_id: String(g.id), sign: "Report helper" });
    expect(seen.at(-1)!.body).toEqual({ text: "status?", to: "room" });
    const agent = await (await import("@/app/api/g/groups/[gid]/agents/[agent]/messages/route")).POST(
      req("/api/g/groups/dad/agents/launcher/messages", { text: "hi", sign: "Report helper" }, auth), { params: Promise.resolve({ gid: "dad", agent: "launcher" }) });
    expect(agent.status).toBe(202);
    expect(seen.at(-1)!.actor).toMatchObject({ type: "guest_agent", sign: "Report helper" });
    expect((await post("dad", { text: "x", to: "room", sign: "y".repeat(61) }, auth)).status).toBe(422);
    expect((await post("dad", { text: "no sign", to: "room" }, auth)).status).toBe(202);
    expect(seen.at(-1)!.actor).not.toHaveProperty("sign");
    jar.cookies = cookie;
    expect((await post("dad", { text: "x", to: "room", sign: "Ari" })).status).toBe(202);
    expect(seen.at(-1)!.actor).toEqual({ type: "guest", id: String(g.id), name: "Guest A" });
  });

  it("history keeps the addressees' display names (to_names)", async () => {
    const { scrub } = await import("@/lib/guest-rooms");
    const e = scrub({ id: 1, ts: 1, thread: "group:dad", kind: "message", data: { text: "ready?", addresses: ["guest-a", "guest-a-claude"], to_names: ["Guest A", "Guest A's Claude"], sender_tag: "Launcher (agent)", internal: 1 } })!;
    expect(e.data).toEqual({ text: "ready?", addresses: ["guest-a", "guest-a-claude"], to_names: ["Guest A", "Guest A's Claude"], sender_tag: "Launcher (agent)" });
  });
});

describe("the guest stream filter", () => {
  it("passes only the caller's rooms, only room kinds, and strips anything internal", async () => {
    const { filterEvent, parseFrames } = await import("@/lib/guest-stream");
    const mine = new Set(["dad"]);
    expect(filterEvent({ id: 1, thread: "group:lgi", kind: "message", data: { text: "x" } }, mine)).toBeNull();
    expect(filterEvent({ id: 2, thread: "project:launcher", kind: "message", data: { text: "x" } }, mine)).toBeNull();
    expect(filterEvent({ id: 3, thread: "main", kind: "message", data: { text: "x" } }, mine)).toBeNull();
    expect(filterEvent({ id: 4, thread: "group:dad", kind: "tool_call", data: { name: "Bash" } }, mine)).toBeNull();
    expect(filterEvent({ id: 5, thread: "group:dad", kind: "thinking", data: { text: "x" } }, mine)).toBeNull();
    const ok = filterEvent({ id: 6, ts: 1, thread: "group:dad", kind: "message", data: { role: "user", text: "hi", sender_tag: "Ari", secret: "no" } }, mine)!;
    expect(ok).toContain("id: 6\nevent: message\n");
    expect(JSON.parse(ok.split("data: ")[1]).data).toEqual({ role: "user", text: "hi", sender_tag: "Ari" });
    const p = parseFrames(": ping\n\nid: 7\nevent: message\ndata: {\"a\":1}\n\nid: 8\nevent: mess");
    expect(p.frames).toEqual([{ id: "7", event: "message", data: '{"a":1}' }]);
    expect(p.rest).toBe("id: 8\nevent: mess");
  });
});

describe("guests' Web Push", () => {
  beforeEach(setup);

  it("agents, Aetheris and the owner notify the room; guests' own messages and other threads don't", async () => {
    const { roomNotification } = await import("@/lib/guest-push");
    const n = roomNotification({ id: 3, thread: "group:dad", kind: "message", data: { role: "assistant", text: "**Build** is green", sender_tag: "Launcher (agent)", actor: { type: "agent" } } });
    expect(n).toEqual({ gid: "dad", except: null, payload: { title: "Dad", body: "Launcher: Build is green", url: "/g/dad", tag: "room-dad" } });
    expect(roomNotification({ id: 4, thread: "group:dad", kind: "message", data: { text: "hi", actor: { type: "owner" }, sender_tag: "Ari" } })?.payload.body).toBe("Ari: hi");
    expect(roomNotification({ id: 5, thread: "group:dad", kind: "message", data: { text: "hi", actor: { type: "guest" } } })).toBeNull();
    expect(roomNotification({ id: 6, thread: "project:launcher", kind: "message", data: { text: "hi", actor: { type: "agent" } } })).toBeNull();
    expect(roomNotification({ id: 7, thread: "group:nope", kind: "message", data: { text: "hi", actor: { type: "agent" } } })).toBeNull();
  });

  it("a guest subscribes; an agent token can't", async () => {
    const { POST, GET } = await import("@/app/api/g/push/route");
    expect((await GET(req("/api/g/push"))).status).toBe(200);
    const sub = { endpoint: "https://push.example/abc", keys: { p256dh: "BPk", auth: "au" } };
    expect((await POST(req("/api/g/push", { action: "subscribe", subscription: sub }))).status).toBe(200);
    expect((await import("@/lib/db")).all("SELECT endpoint FROM guest_push")).toEqual([{ endpoint: "https://push.example/abc" }]);
    const { listGuests } = await import("@/lib/guests");
    const { token } = (await import("@/lib/groups")).createToken(listGuests()[0].id, "Bot", ["dad"]);
    jar.cookies = {};
    expect((await GET(req("/api/g/push", undefined, { authorization: `Bearer ${token}` }))).status).toBe(401);
  });
});

describe("owner push for group alerts", () => {
  it("a group_alert notice marked push reaches the owner's phones; other notices don't", async () => {
    const { classify } = await import("@/lib/push");
    expect(classify({ id: 9, ts: 1, thread: "main", kind: "notice", data: { text: "Guest A asks to push in Dad", source: "group_alert", push: true } }))
      .toEqual({ v: 1, kind: "message", thread: "main", title: "Aetheris · groups", body: "Guest A asks to push in Dad", event_id: 9 });
    expect(classify({ id: 10, ts: 1, thread: "main", kind: "notice", data: { text: "x", level: "info" } })).toBeNull();
  });
});

describe("a guest's own Claude token", () => {
  beforeEach(setup);

  it("create (shown once, with the command), rotate (old one dies), revoke; at most 3; audited; not for tokens", async () => {
    const { GET, POST } = await import("@/app/api/g/tokens/route");
    const { tokenFromRequest } = await import("@/lib/groups");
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
    const other = (await import("@/lib/groups")).listTokens().find((t) => t.status === "active")!;
    const auth = { authorization: `Bearer ${(await (await POST(req("/api/g/tokens", { action: "create" }))).json()).token}` };
    jar.cookies = {};
    expect((await GET(req("/api/g/tokens", undefined, auth))).status).toBe(401);
    expect((await POST(req("/api/g/tokens", { action: "revoke", id: other.id }, auth))).status).toBe(401);
    const log = (await import("@/lib/db")).all<{ action: string; actor: string }>("SELECT action, actor FROM audit WHERE action LIKE 'guest.token_%' ORDER BY id");
    expect(log.map((l) => l.action)).toEqual(["guest.token_created_self", "guest.token_rotated_self", "guest.token_created_self", "guest.token_created_self", "guest.token_revoked_self", "guest.token_created_self"]);
    expect(log.every((l) => /^guest:\d+$/.test(l.actor))).toBe(true);
  });
});

describe("people's addresses (notify the person, wake their AI)", () => {
  beforeEach(setup);

  it("each member has <name> and <name>-claude in the snapshot; a room message may be addressed to them", async () => {
    const { groupAddresses, snapshot } = await import("@/lib/groups");
    const a = groupAddresses("dad");
    expect(a.map((x) => [x.id, x.kind])).toEqual([["guest-a", "person"], ["guest-a-claude", "ai"]]);
    expect(snapshot("dad")!.addresses).toEqual(a);
    const ok = await post("dad", { text: "for you", to: "guest-a, guest-a-claude" });
    expect(ok.status).toBe(202);
    expect(seen.at(-1)!.body).toMatchObject({ to: "guest-a,guest-a-claude" });
    expect((await post("dad", { text: "x", to: "guest-a,launcher" })).status).toBe(422);
  });

  it("a message to the person notifies only them, and not for their own message", async () => {
    const { roomNotification } = await import("@/lib/guest-push");
    const g = (await import("@/lib/guests")).listGuests()[0];
    const n = roomNotification({ id: 9, thread: "group:dad/launcher", kind: "message", data: { role: "assistant", text: "Which one? @guest-a", sender_tag: "Launcher (agent)", actor: { type: "agent", id: "launcher" }, addresses: ["guest-a"] } });
    expect(n?.only).toEqual([g.id]);
    expect(n?.payload.url).toBe("/g/dad/launcher");
    expect(roomNotification({ id: 10, thread: "group:dad", kind: "message", data: { text: "hi @guest-a", actor: { type: "guest", id: String(g.id) }, addresses: ["guest-a"] } })).toBeNull();
    expect(roomNotification({ id: 11, thread: "group:dad", kind: "message", data: { text: "from Ari", actor: { type: "owner" }, sender_tag: "Ari", addresses: ["guest-a"] } })?.only).toEqual([g.id]);
  });
});
