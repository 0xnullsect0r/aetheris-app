// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
// Guests' grants (docs/guests.md): the owner's admin, the snapshot the orchestrator gets, and the migration from groups.
import { mkdtempSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const jar = vi.hoisted(() => ({ cookies: {} as Record<string, string> }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (name: string) => (jar.cookies[name] ? { name, value: jar.cookies[name] } : undefined) }),
  headers: async () => new Headers(),
}));

const req = (url: string, body?: unknown) =>
  new Request(`http://aetheris.test${url}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": "10.0.0.7" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const cookieOf = (res: Response, name: string) => new RegExp(`${name}=([^;]*)`).exec(res.headers.get("set-cookie") ?? "")?.[1];

// A stand-in orchestrator: records the snapshots pushed to it; `old` makes it one without the guests API (404).
const pushed: { method: string; path: string; body: unknown }[] = [];
const backend = { old: false };
let server: Server;
beforeAll(async () => {
  server = createServer((r, s) => {
    let data = "";
    r.on("data", (c) => (data += c));
    r.on("end", () => {
      pushed.push({ method: r.method!, path: r.url!, body: data ? JSON.parse(data) : null });
      if (backend.old && r.url!.startsWith("/app/v1/guests")) {
        s.writeHead(404, { "content-type": "text/plain" });
        return s.end("404: Not Found");
      }
      s.writeHead(200, { "content-type": "application/json" });
      if (r.url === "/app/v1/threads") return s.end(JSON.stringify({ threads: [{ id: "main", kind: "main" }, { id: "project:launcher", kind: "project", project: "launcher", title: "Launcher" }] }));
      if (r.url === "/app/v1/guests") return s.end('{"guests":[]}');
      s.end('{"ok":true}');
    });
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  const a = server.address();
  process.env.AETHERIS_API_URL = `http://127.0.0.1:${typeof a === "object" && a ? a.port : 0}`;
  process.env.AETHERIS_APP_TOKEN = "test-app-token";
});
afterAll(() => server.close());

async function owner() {
  process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), "aetheris-grants-"));
  process.env.SECRET_KEY = "grants-test-secret-".padEnd(48, "x");
  process.env.PUBLIC_URL = "https://aetheris.example";
  (await import("@/lib/db")).resetDb();
  (await import("@/lib/ratelimit")).resetLimits();
  jar.cookies = {};
  pushed.length = 0;
  backend.old = false;
  const r = await (await import("@/app/api/auth/setup/route")).POST(req("/api/auth/setup", { name: "Ari", password: "correct horse battery" }));
  jar.cookies = { ae_session: cookieOf(r, "ae_session")! };
}

const guestsApi = async (body: Record<string, unknown>) => (await import("@/app/api/guests/route")).POST(req("/api/guests", body));
const fresh = async () => (await import("@/lib/fresh")).markFresh();
const deleted = (id: number) => pushed.some((p) => p.method === "DELETE" && p.path === `/app/v1/guests/${id}`);
const lastPut = (id: number) => pushed.filter((p) => p.method === "PUT" && p.path === `/app/v1/guests/${id}`).at(-1)?.body as Record<string, unknown>;

describe("guests admin", () => {
  beforeEach(owner);

  it("a guest is granted agents; each change sends the orchestrator their snapshot in its validate shape", async () => {
    const add = await (await guestsApi({ action: "create", name: "Andrew", agents: ["cei", "red-wagon-rentals", "bad key!"] })).json();
    expect(add.invite.url).toMatch(/^https:\/\/aetheris\.example\/invite\/[\w-]{40,}$/);
    expect(add.synced).toBe(true);
    expect(lastPut(add.id)).toEqual({
      name: "Andrew", agents: ["cei", "red-wagon-rentals"], full_history: [],
      addresses: [{ id: "andrew", kind: "person", name: "Andrew" }, { id: "andrew-claude", kind: "ai", name: "Andrew's Claude" }],
      tokens: [], rules: "", agent_rules: {}, permissions: { default: {}, agents: {}, tokens: {} },
    });
    await guestsApi({ action: "agents", id: add.id, projects: ["cei", "soc2-tenancy"] });
    expect(lastPut(add.id).agents).toEqual(["cei", "soc2-tenancy"]);
    // history, rules and per-agent rules need a fresh confirmation
    expect((await guestsApi({ action: "history", id: add.id, project: "cei", full: true })).status).toBe(403);
    await fresh();
    expect((await guestsApi({ action: "history", id: add.id, project: "cei", full: true })).status).toBe(200);
    expect((await guestsApi({ action: "history", id: add.id, project: "launcher", full: true })).status).toBe(404);
    await guestsApi({ action: "rules", id: add.id, rules: "Be patient." });
    await guestsApi({ action: "agent-rules", id: add.id, project: "soc2-tenancy", rules: "Only the public docs." });
    expect(lastPut(add.id)).toMatchObject({ full_history: ["cei"], rules: "Be patient.", agent_rules: { "soc2-tenancy": "Only the public docs." } });
    // the owner's sidebar learns who an agent is shared with
    const { sharedWith } = await import("@/lib/grants");
    expect(Object.fromEntries(sharedWith())).toEqual({ cei: ["Andrew"], "soc2-tenancy": ["Andrew"] });
    // the admin state the page shows
    const st = await (await (await import("@/app/api/guests/route")).GET(req("/api/guests"))).json();
    expect(st.backend).toBe("ok");
    expect(st.guests[0].agents).toEqual([{ project: "cei", rules: "", full_history: true }, { project: "soc2-tenancy", rules: "Only the public docs.", full_history: false }]);
    expect(st.projects).toEqual([{ project: "launcher", title: "Launcher", archived: false }]);
  });

  it("permissions: the agent's row, then the guest's default, then built-in; a token may only be stricter", async () => {
    const add = await (await guestsApi({ action: "create", name: "Guest A", agents: ["launcher", "docker-stack"] })).json();
    expect((await guestsApi({ action: "permission", id: add.id, subject: "default", perm: "edit", mode: "allow" })).status).toBe(403);
    await fresh();
    await guestsApi({ action: "permission", id: add.id, subject: "default", perm: "edit", mode: "allow" });
    await guestsApi({ action: "permission", id: add.id, subject: "agent:launcher", perm: "push", mode: "allow" });
    expect((await guestsApi({ action: "permission", id: add.id, subject: "group:x", perm: "push", mode: "allow" })).status).toBe(400);
    const { effective } = await import("@/lib/grants");
    expect(effective(add.id, "launcher")).toMatchObject({ answer: "allow", edit: "allow", push: "allow", deploy: "ask", outward: "deny" });
    expect(effective(add.id, "docker-stack").push).toBe("ask");
    const tok = await (await guestsApi({ action: "token-create", id: add.id, name: "Guest A's Claude" })).json();
    expect(tok.token).toMatch(/^agt_/);
    const tid = tok.state.guests[0].tokens[0].id;
    await guestsApi({ action: "permission", id: add.id, subject: `token:${tid}`, perm: "push", mode: "deny" });
    await guestsApi({ action: "permission", id: add.id, subject: `token:${tid}`, perm: "outward", mode: "allow" });
    const t = effective(add.id, "launcher", tid);
    expect(t.push).toBe("deny");
    expect(t.outward).toBe("deny"); // a token row can't loosen
    const snap = lastPut(add.id) as { tokens: unknown[]; permissions: unknown };
    expect(snap.tokens).toEqual([{ id: String(tid), name: "Guest A's Claude" }]);
    expect(snap.permissions).toEqual({ default: { edit: "allow" }, agents: { launcher: { push: "allow" } }, tokens: { [String(tid)]: { push: "deny", outward: "allow" } } });
    // removing the agent drops its row
    await guestsApi({ action: "agents", id: add.id, projects: ["docker-stack"] });
    expect((lastPut(add.id) as { permissions: { agents: unknown } }).permissions.agents).toEqual({});
  });

  it("a token's agents are within its guest's; losing a grant cuts the token off from it too", async () => {
    const add = await (await guestsApi({ action: "create", name: "Guest A", agents: ["launcher", "docker-stack"] })).json();
    await fresh();
    const tok = await (await guestsApi({ action: "token-create", id: add.id, name: "Bot", agents: ["launcher", "secret"] })).json();
    const all = await (await guestsApi({ action: "token-create", id: add.id, name: "All" })).json();
    const { tokenFromRequest } = await import("@/lib/grants");
    const call = (t: string) => tokenFromRequest(new Request("http://x/api/g/me", { headers: { authorization: `Bearer ${t}` } }));
    expect(call(tok.token)?.agents).toEqual(["launcher"]);
    expect(call(all.token)?.agents).toEqual(["docker-stack", "launcher"]);
    expect((lastPut(add.id) as { tokens: unknown[] }).tokens).toEqual([
      { id: expect.any(String), name: "Bot", agents: ["launcher"] },
      { id: expect.any(String), name: "All" },
    ]);
    await guestsApi({ action: "agents", id: add.id, projects: ["docker-stack", "cei"] });
    expect(call(tok.token)?.agents).toEqual([]);
    expect(call(all.token)?.agents).toEqual(["cei", "docker-stack"]);
    await guestsApi({ action: "suspend", id: add.id });
    expect(call(all.token)).toBeNull();
    expect(deleted(add.id)).toBe(true);
    await guestsApi({ action: "reactivate", id: add.id });
    expect(call(all.token)?.agents).toEqual(["cei", "docker-stack"]);
    await guestsApi({ action: "token-revoke", token: all.state.guests[0].tokens[1].id });
    expect(call(all.token)).toBeNull();
    expect((lastPut(add.id) as { tokens: { name: string }[] }).tokens.map((t) => t.name)).toEqual(["Bot"]);
  });

  it("revoking a guest needs a fresh confirmation, removes everything but history and deletes them on the orchestrator", async () => {
    const add = await (await guestsApi({ action: "create", name: "Guest A", agents: ["launcher"] })).json();
    expect((await guestsApi({ action: "revoke", id: add.id })).status).toBe(403);
    await fresh();
    expect((await guestsApi({ action: "revoke", id: add.id })).status).toBe(200);
    const { getGuest } = await import("@/lib/guests");
    expect(getGuest(add.id)?.status).toBe("revoked");
    expect((await import("@/lib/grants")).guestAgents(add.id)).toEqual([]);
    expect(deleted(add.id)).toBe(true);
    const audit = (await import("@/lib/db")).all<{ action: string; actor: string }>("SELECT action, actor FROM audit WHERE action LIKE 'guest.%' ORDER BY id");
    expect(audit.map((a) => a.action)).toEqual(["guest.created", "guest.invite_created", "guest.revoked"]);
    expect(audit.every((a) => a.actor === "owner")).toBe(true);
  });

  it("an orchestrator without the guests API: saved here, 'backend update pending', sent by Sync once it's updated", async () => {
    backend.old = true;
    const add = await (await guestsApi({ action: "create", name: "Guest A", agents: ["launcher"] })).json();
    expect(add.synced).toBe(false);
    expect(add.state.backend).toBe("pending");
    expect(add.state.guests[0].sync).toMatchObject({ ok: false, pending: true, error: expect.stringContaining("backend update pending") });
    expect((await import("@/lib/grants")).guestAgents(add.id)).toEqual(["launcher"]);
    backend.old = false;
    const s = await (await guestsApi({ action: "sync" })).json();
    expect(s.ok).toBe(true);
    expect(s.state.guests[0].sync).toMatchObject({ ok: true });
    expect(lastPut(add.id).agents).toEqual(["launcher"]);
  });
});

describe("the audit log", () => {
  beforeEach(owner);

  it("filters by guest and agent, counts a token's rows as its guest's, and exports safe CSV", async () => {
    const a = await (await guestsApi({ action: "create", name: "Guest A", agents: ["lgi", "family"] })).json();
    const b = await (await guestsApi({ action: "create", name: "=cmd|evil", agents: ["family"] })).json();
    const { audit } = await import("@/lib/db");
    const { createToken } = await import("@/lib/grants");
    const t = createToken(a.id, "Bot", ["lgi"]);
    audit("guest.message", "5 chars", "1.2.3.4", { actor: `guest:${a.id}`, group: "lgi" });
    audit("guest.message", "9 chars", "1.2.3.4", { actor: `token:${t.row.id}`, group: "lgi" });
    audit("guest.message", "7 chars", "1.2.3.5", { actor: `guest:${b.id}`, group: "family" });
    const { GET } = await import("@/app/api/audit/route");
    const rows = async (q: string) => (await (await GET(req(`/api/audit?${q}`))).json()).rows as { action: string; actor: string; group: string }[];
    expect((await rows(`guest=${a.id}`)).filter((r) => r.action === "guest.message").map((r) => r.actor)).toEqual([`token:${t.row.id}`, `guest:${a.id}`]);
    expect((await rows("agent=family")).filter((r) => r.action === "guest.message").map((r) => r.actor)).toEqual([`guest:${b.id}`]);
    expect((await rows("group=family")).filter((r) => r.action === "guest.message").map((r) => r.actor)).toEqual([`guest:${b.id}`]);
    const csv = await (await GET(req("/api/audit?format=csv"))).text();
    expect(csv.split("\n")[0]).toBe("time,source,action,actor,about,detail,ip");
    expect(csv).toContain("'=cmd|evil");
    expect(csv).not.toMatch(/,=cmd/);
  });
});

describe("the migration from groups to grants", () => {
  /** A database as the previous image left it (schema 7: groups, rooms, memberships), then migrated. */
  async function migrated(seed: (d: DatabaseSync) => void) {
    const { MIGRATIONS, migrate } = await import("@/lib/db");
    const d = new DatabaseSync(":memory:");
    d.exec("PRAGMA foreign_keys = ON; CREATE TABLE schema_version (version INTEGER NOT NULL); INSERT INTO schema_version VALUES (7)");
    for (const m of MIGRATIONS.slice(0, 7)) d.exec(m as string);
    seed(d);
    expect(migrate(d)).toMatchObject({ from: 7, to: MIGRATIONS.length });
    return d;
  }
  const q = (d: DatabaseSync, sql: string) => d.prepare(sql).all().map((r) => ({ ...r }));

  it("the live data: Andrew in andrew and lackner-lgi gets their five agents, keeps his token and permissions; the groups go", async () => {
    const d = await migrated((d) => {
      d.exec(`
        INSERT INTO guests (id, name, created_at) VALUES (1, 'Andrew', 1);
        INSERT INTO groups (id, name, created_at) VALUES ('andrew', 'Andrew', 1), ('lackner-lgi', 'Lackner/LGI', 1);
        UPDATE groups SET parent_id = 'andrew' WHERE id = 'lackner-lgi';
        INSERT INTO group_agents VALUES ('andrew', 'cei'), ('andrew', 'red-wagon-rentals'), ('andrew', 'soc2-tenancy'), ('lackner-lgi', 'lackner-boot'), ('lackner-lgi', 'sixinone-docker');
        INSERT INTO guest_groups VALUES (1, 'andrew'), (1, 'lackner-lgi');
        INSERT INTO guest_tokens (id, guest_id, name, token_hash, created_at) VALUES (4, 1, 'Andrew''s Claude', 'h4', 1);
        INSERT INTO guest_token_groups VALUES (4, 'andrew'), (4, 'lackner-lgi');
        INSERT INTO settings VALUES ('groups.sync.andrew', '{"ok":true}');
      `);
      for (const gid of ["andrew", "lackner-lgi"]) for (const a of ["answer", "edit", "push", "deploy", "outward", "spend", "new_work"]) {
        d.prepare("INSERT INTO permissions VALUES (?, 'default', ?, 'allow')").run(gid, a);
      }
    });
    expect(q(d, "SELECT guest_id, project, full_history FROM guest_agents ORDER BY project")).toEqual(
      ["cei", "lackner-boot", "red-wagon-rentals", "sixinone-docker", "soc2-tenancy"].map((p) => ({ guest_id: 1, project: p, full_history: 1 })));
    expect(q(d, "SELECT id, name, status, agents FROM guest_tokens")).toEqual([{ id: 4, name: "Andrew's Claude", status: "active", agents: null }]);
    expect(q(d, "SELECT subject, action, mode FROM guest_permissions ORDER BY action").every((r) => r.subject === "default" && r.mode === "allow")).toBe(true);
    expect(q(d, "SELECT COUNT(*) AS n FROM guest_permissions")).toEqual([{ n: 7 }]);
    expect(q(d, "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('groups', 'group_agents', 'guest_groups', 'guest_token_groups', 'permissions')")).toEqual([]);
    expect(q(d, "SELECT key, value FROM settings ORDER BY key")).toEqual([{ key: "guests.pushAll", value: "1" }]);
  });

  it("keeps what differed between groups: rules per agent, per-agent modes, a token's subset and its strictest rows", async () => {
    const d = await migrated((d) => d.exec(`
      INSERT INTO guests (id, name, created_at) VALUES (1, 'Sam', 1), (2, 'Kim', 1), (3, 'Nobody', 1);
      INSERT INTO groups (id, name, rules, created_at) VALUES ('a', 'A', 'Be brief.', 1), ('b', 'B', '', 1), ('c', 'C', '', 1);
      INSERT INTO group_agents VALUES ('a', 'one'), ('a', 'two'), ('b', 'three'), ('c', 'four');
      INSERT INTO guest_groups VALUES (1, 'a'), (1, 'b'), (2, 'c');
      INSERT INTO permissions VALUES ('a', 'default', 'edit', 'allow'), ('b', 'default', 'edit', 'deny'), ('a', 'guest:1', 'push', 'allow'), ('a', 'default', 'answer', 'allow'), ('b', 'default', 'answer', 'allow');
      INSERT INTO guest_tokens (id, guest_id, name, token_hash, created_at) VALUES (7, 1, 'Bot', 'h7', 1);
      INSERT INTO guest_token_groups VALUES (7, 'b');
      INSERT INTO permissions VALUES ('b', 'token:7', 'spend', 'deny');
    `));
    expect(q(d, "SELECT guest_id, project, rules FROM guest_agents ORDER BY guest_id, project")).toEqual([
      { guest_id: 1, project: "one", rules: "Be brief." }, { guest_id: 1, project: "three", rules: "" }, { guest_id: 1, project: "two", rules: "Be brief." },
      { guest_id: 2, project: "four", rules: "" },
    ]);
    expect(q(d, "SELECT guest_id, subject, action, mode FROM guest_permissions ORDER BY guest_id, subject, action")).toEqual([
      { guest_id: 1, subject: "agent:one", action: "edit", mode: "allow" },
      { guest_id: 1, subject: "agent:one", action: "push", mode: "allow" },
      { guest_id: 1, subject: "agent:three", action: "edit", mode: "deny" },
      { guest_id: 1, subject: "agent:two", action: "edit", mode: "allow" },
      { guest_id: 1, subject: "agent:two", action: "push", mode: "allow" },
      { guest_id: 1, subject: "default", action: "answer", mode: "allow" },
      { guest_id: 1, subject: "token:7", action: "spend", mode: "deny" },
    ]);
    expect(q(d, "SELECT agents FROM guest_tokens WHERE id = 7")).toEqual([{ agents: '["three"]' }]);
  });

  it("a fresh database migrates through without data", async () => {
    process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), "aetheris-grants-fresh-"));
    const db = await import("@/lib/db");
    db.resetDb();
    expect(db.all("SELECT name FROM sqlite_master WHERE name = 'guest_agents'")).toEqual([{ name: "guest_agents" }]);
    expect(db.kvGet("guests.pushAll")).toBeNull();
  });
});
