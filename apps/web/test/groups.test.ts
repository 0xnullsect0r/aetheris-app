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

const req = (url: string, body?: unknown) =>
  new Request(`http://aetheris.test${url}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": "10.0.0.7" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const cookieOf = (res: Response, name: string) => new RegExp(`${name}=([^;]*)`).exec(res.headers.get("set-cookie") ?? "")?.[1];

// A stand-in backend: records the snapshots pushed to it.
const pushed: { method: string; path: string; body: unknown }[] = [];
let server: Server;
beforeAll(async () => {
  server = createServer((r, s) => {
    let data = "";
    r.on("data", (c) => (data += c));
    r.on("end", () => {
      pushed.push({ method: r.method!, path: r.url!, body: data ? JSON.parse(data) : null });
      s.writeHead(r.url === "/app/v1/threads" ? 200 : 200, { "content-type": "application/json" });
      s.end(r.url === "/app/v1/threads" ? JSON.stringify({ threads: [{ id: "main", kind: "main" }, { id: "project:launcher", kind: "project", project: "launcher", title: "Launcher" }] }) : '{"ok":true}');
    });
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  const a = server.address();
  process.env.AETHERIS_API_URL = `http://127.0.0.1:${typeof a === "object" && a ? a.port : 0}`;
  process.env.AETHERIS_APP_TOKEN = "test-app-token";
});
afterAll(() => server.close());

async function owner() {
  process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), "aetheris-groups-"));
  process.env.SECRET_KEY = "groups-test-secret-".padEnd(48, "x");
  process.env.PUBLIC_URL = "https://aetheris.example";
  (await import("@/lib/db")).resetDb();
  (await import("@/lib/ratelimit")).resetLimits();
  jar.cookies = {};
  pushed.length = 0;
  const r = await (await import("@/app/api/auth/setup/route")).POST(req("/api/auth/setup", { name: "Ari", password: "correct horse battery" }));
  jar.cookies = { ae_session: cookieOf(r, "ae_session")! };
}

const groupsApi = async (body: Record<string, unknown>) => (await import("@/app/api/groups/route")).POST(req("/api/groups", body));
const guestsApi = async (body: Record<string, unknown>) => (await import("@/app/api/guests/route")).POST(req("/api/guests", body));

describe("groups admin", () => {
  beforeEach(owner);

  it("two groups sharing agents, rename and delete, each change pushed to the backend", async () => {
    expect((await groupsApi({ action: "create", name: "LGI", id: "lgi" })).status).toBe(200);
    await groupsApi({ action: "agents", gid: "lgi", projects: ["launcher", "docker-stack"] });
    await groupsApi({ action: "create", name: "Family", id: "family" });
    await groupsApi({ action: "agents", gid: "family", projects: ["launcher", "docker-stack", "rentals", "archive-site"] });
    const { listGroups } = await import("@/lib/groups");
    const gs = listGroups();
    expect(gs.map((g) => [g.id, g.agents])).toEqual([
      ["family", ["archive-site", "docker-stack", "launcher", "rentals"]],
      ["lgi", ["docker-stack", "launcher"]],
    ]);
    const last = pushed.filter((p) => p.method === "PUT" && p.path === "/app/v1/groups/family").at(-1)!.body as { agents: string[]; name: string };
    expect(last.agents).toContain("rentals");
    expect((await groupsApi({ action: "rename", gid: "lgi", name: "Lackner group" })).status).toBe(200);
    expect(listGroups().find((g) => g.id === "lgi")?.name).toBe("Lackner group");
    // delete needs a fresh confirmation
    const d1 = await groupsApi({ action: "delete", gid: "lgi" });
    expect(d1.status).toBe(403);
    expect((await d1.json()).reauth).toBe(true);
    await (await import("@/lib/fresh")).markFresh();
    expect((await groupsApi({ action: "delete", gid: "lgi" })).status).toBe(200);
    expect(listGroups().map((g) => g.id)).toEqual(["family"]);
    expect(pushed.some((p) => p.method === "DELETE" && p.path === "/app/v1/groups/lgi")).toBe(true);
  });

  it("a default agent must be one of the group's; removing it from the group clears it", async () => {
    await groupsApi({ action: "create", name: "LGI", id: "lgi" });
    await groupsApi({ action: "agents", gid: "lgi", projects: ["launcher", "docker-stack"] });
    expect((await groupsApi({ action: "default", gid: "lgi", project: "nope" })).status).toBe(400);
    expect((await groupsApi({ action: "default", gid: "lgi", project: "launcher" })).status).toBe(200);
    await groupsApi({ action: "agents", gid: "lgi", projects: ["docker-stack"] });
    const { getGroup, defaultAgent } = await import("@/lib/groups");
    expect(getGroup("lgi")?.default_agent).toBeNull();
    expect(defaultAgent(getGroup("lgi")!)).toBe("docker-stack");
  });

  it("permissions: guest row, then group default, then built-in; a token may only be stricter; changes need a fresh confirmation", async () => {
    await groupsApi({ action: "create", name: "LGI", id: "lgi" });
    const add = await (await guestsApi({ action: "create", name: "Guest A", groups: ["lgi"] })).json();
    expect(add.invite.url).toMatch(/^https:\/\/aetheris\.example\/invite\/[\w-]{40,}$/);
    expect((await groupsApi({ action: "permission", gid: "lgi", subject: "default", perm: "edit", mode: "allow" })).status).toBe(403);
    await (await import("@/lib/fresh")).markFresh();
    await groupsApi({ action: "permission", gid: "lgi", subject: "default", perm: "edit", mode: "allow" });
    await groupsApi({ action: "permission", gid: "lgi", subject: `guest:${add.id}`, perm: "push", mode: "allow" });
    const { effective } = await import("@/lib/groups");
    const e = effective("lgi", add.id);
    expect(e).toMatchObject({ answer: "allow", edit: "allow", push: "allow", deploy: "ask", outward: "deny" });
    const tok = await (await guestsApi({ action: "token-create", id: add.id, name: "Guest A's Claude", groups: ["lgi"] })).json();
    expect(tok.token).toMatch(/^agt_/);
    const tid = tok.state.guests[0].tokens[0].id;
    await groupsApi({ action: "permission", gid: "lgi", subject: `token:${tid}`, perm: "push", mode: "deny" });
    await groupsApi({ action: "permission", gid: "lgi", subject: `token:${tid}`, perm: "outward", mode: "allow" });
    const t = effective("lgi", add.id, tid);
    expect(t.push).toBe("deny");
    expect(t.outward).toBe("deny"); // a token row can't loosen
    const snap = pushed.filter((p) => p.path === "/app/v1/groups/lgi").at(-1)!.body as { members: unknown[]; tokens: unknown[]; permissions: { guests: Record<string, unknown> } };
    expect(snap.members).toEqual([{ id: String(add.id), name: "Guest A" }]);
    expect(snap.tokens).toEqual([{ id: String(tid), name: "Guest A's Claude", guest_id: String(add.id) }]);
    expect(snap.permissions.guests[String(add.id)]).toEqual({ push: "allow" });
  });

  it("a token's groups are a subset of its guest's; leaving a group cuts the token off too", async () => {
    await groupsApi({ action: "create", name: "LGI", id: "lgi" });
    await groupsApi({ action: "create", name: "Family", id: "family" });
    await groupsApi({ action: "create", name: "Secret", id: "secret" });
    const add = await (await guestsApi({ action: "create", name: "Guest A", groups: ["lgi", "family"] })).json();
    await (await import("@/lib/fresh")).markFresh();
    const tok = await (await guestsApi({ action: "token-create", id: add.id, name: "Bot", groups: ["lgi", "family", "secret"] })).json();
    const { tokenFromRequest } = await import("@/lib/groups");
    const call = () => tokenFromRequest(new Request("http://x/api/g/me", { headers: { authorization: `Bearer ${tok.token}` } }));
    expect(call()?.groups).toEqual(["family", "lgi"]);
    await guestsApi({ action: "groups", id: add.id, groups: ["family"] });
    expect(call()?.groups).toEqual(["family"]);
    await guestsApi({ action: "suspend", id: add.id });
    expect(call()).toBeNull();
    await guestsApi({ action: "reactivate", id: add.id });
    expect(call()?.groups).toEqual(["family"]);
    await guestsApi({ action: "token-revoke", token: tok.state.guests[0].tokens[0].id });
    expect(call()).toBeNull();
  });

  it("revoking a guest needs a fresh confirmation and removes everything but history", async () => {
    await groupsApi({ action: "create", name: "LGI", id: "lgi" });
    const add = await (await guestsApi({ action: "create", name: "Guest A", groups: ["lgi"] })).json();
    expect((await guestsApi({ action: "revoke", id: add.id })).status).toBe(403);
    await (await import("@/lib/fresh")).markFresh();
    expect((await guestsApi({ action: "revoke", id: add.id })).status).toBe(200);
    const { getGuest } = await import("@/lib/guests");
    expect(getGuest(add.id)?.status).toBe("revoked");
    const snap = pushed.filter((p) => p.path === "/app/v1/groups/lgi").at(-1)!.body as { members: unknown[] };
    expect(snap.members).toEqual([]);
    const audit = (await import("@/lib/db")).all<{ action: string; actor: string }>("SELECT action, actor FROM audit WHERE action LIKE 'guest.%' ORDER BY id");
    expect(audit.map((a) => a.action)).toEqual(["guest.created", "guest.invite_created", "guest.revoked"]);
    expect(audit.every((a) => a.actor === "owner")).toBe(true);
  });
});

describe("the audit log", () => {
  beforeEach(owner);

  it("filters by guest and group, counts a token's rows as its guest's, and exports safe CSV", async () => {
    await groupsApi({ action: "create", name: "LGI", id: "lgi" });
    await groupsApi({ action: "create", name: "Family", id: "family" });
    const a = await (await guestsApi({ action: "create", name: "Guest A", groups: ["lgi", "family"] })).json();
    const b = await (await guestsApi({ action: "create", name: "=cmd|evil", groups: ["family"] })).json();
    const { audit } = await import("@/lib/db");
    const { createToken } = await import("@/lib/groups");
    const t = createToken(a.id, "Bot", ["lgi"]);
    audit("guest.message", "5 chars", "1.2.3.4", { actor: `guest:${a.id}`, group: "lgi" });
    audit("guest.message", "9 chars", "1.2.3.4", { actor: `token:${t.row.id}`, group: "lgi" });
    audit("guest.message", "7 chars", "1.2.3.5", { actor: `guest:${b.id}`, group: "family" });
    const { GET } = await import("@/app/api/audit/route");
    const rows = async (q: string) => (await (await GET(req(`/api/audit?${q}`))).json()).rows as { action: string; actor: string; group: string }[];
    expect((await rows(`guest=${a.id}`)).filter((r) => r.action === "guest.message").map((r) => r.actor)).toEqual([`token:${t.row.id}`, `guest:${a.id}`]);
    expect((await rows("group=family")).filter((r) => r.action === "guest.message").map((r) => r.actor)).toEqual([`guest:${b.id}`]);
    const csv = await (await GET(req("/api/audit?format=csv"))).text();
    expect(csv.split("\n")[0]).toBe("time,source,action,actor,group,detail,ip");
    expect(csv).toContain("'=cmd|evil");
    expect(csv).not.toMatch(/,=cmd/);
  });
});

describe("the group tree", () => {
  it("nests subgroups in their parent, keeps orphans at the top, survives cycles, and lists grouped agents", async () => {
    const { buildTree, groupedProjects } = await import("@/lib/group-tree");
    const gs = [
      { id: "andrew", name: "Andrew", parent_id: null, agents: ["cei", "sixinone-docker"] },
      { id: "lackner-lgi", name: "Lackner/LGI", parent_id: "andrew", agents: ["lackner-boot", "sixinone-docker"] },
      { id: "orphan", name: "Orphan", parent_id: "not-visible", agents: [] },
    ];
    const t = buildTree(gs);
    expect(t.map((n) => n.group.id)).toEqual(["andrew", "orphan"]);
    expect(t[0].children.map((n) => n.group.id)).toEqual(["lackner-lgi"]);
    expect([...groupedProjects(gs)].sort()).toEqual(["cei", "lackner-boot", "sixinone-docker"]);
    const cyc = buildTree([{ id: "a", name: "A", parent_id: "b", agents: [] }, { id: "b", name: "B", parent_id: "a", agents: [] }]);
    expect(cyc).toEqual([]); // a cycle can't be saved (setParent refuses it); if it ever existed, nothing loops
  });
});

describe("one agent, one group per person", () => {
  beforeEach(owner);

  it("refuses a change that gives a guest the same agent in two groups; an old clash doesn't block other edits", async () => {
    await groupsApi({ action: "create", name: "Andrew", id: "andrew" });
    await groupsApi({ action: "agents", gid: "andrew", projects: ["cei", "docker-stack"] });
    await groupsApi({ action: "create", name: "LGI", id: "lgi" });
    await groupsApi({ action: "agents", gid: "lgi", projects: ["launcher"] });
    const a = await (await guestsApi({ action: "create", name: "Guest A", groups: ["andrew", "lgi"] })).json();
    // adding an agent the guest already has in another group: 409
    const r = await groupsApi({ action: "agents", gid: "lgi", projects: ["launcher", "docker-stack"] });
    expect(r.status).toBe(409);
    expect((await r.json()).error).toContain("Guest A: docker-stack in Andrew and LGI");
    // a group of another person may have the same agent
    await groupsApi({ action: "create", name: "Other", id: "other" });
    expect((await groupsApi({ action: "agents", gid: "other", projects: ["docker-stack"] })).status).toBe(200);
    // …but putting Guest A in it too is refused
    expect((await guestsApi({ action: "groups", id: a.id, groups: ["andrew", "lgi", "other"] })).status).toBe(409);
    // a new guest whose groups would clash: refused, and not left behind
    expect((await guestsApi({ action: "create", name: "Guest B", groups: ["andrew", "other"] })).status).toBe(409);
    // an existing clash (made directly in the database) is reported, and unrelated edits still work
    const { run } = await import("@/lib/db");
    run("INSERT INTO group_agents (group_id, project) VALUES ('lgi', 'cei')");
    const { clashes } = await import("@/lib/groups");
    expect(clashes()).toEqual(["Guest A: cei in Andrew and LGI"]);
    expect((await groupsApi({ action: "agents", gid: "andrew", projects: ["cei", "docker-stack", "archive"] })).status).toBe(200);
    expect((await (await import("@/app/api/groups/route")).GET(req("/api/groups"))).status).toBe(200);
  });

  it("the tree shows an agent once, under its deepest group", async () => {
    const { homeGroups } = await import("@/lib/group-tree");
    const home = homeGroups([
      { id: "andrew", name: "Andrew", parent_id: null, agents: ["cei", "lackner-boot", "sixinone-docker"] },
      { id: "lackner-lgi", name: "Lackner/LGI", parent_id: "andrew", agents: ["lackner-boot", "sixinone-docker"] },
    ]);
    expect(Object.fromEntries(home)).toEqual({ cei: "andrew", "lackner-boot": "lackner-lgi", "sixinone-docker": "lackner-lgi" });
  });
});
