// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
// The "Owner settings" device scope (`admin`): owner admin routes from a paired desktop (eDEX-DE), and what it can't do.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const jar = vi.hoisted(() => ({ cookie: undefined as string | undefined }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (name: string) => (jar.cookie && name === "ae_session" ? { name, value: jar.cookie } : undefined) }),
  headers: async () => new Headers(),
}));

const req = (url: string, init: { body?: unknown; method?: string; headers?: Record<string, string> } = {}) =>
  new Request(`http://aetheris.test${url}`, {
    method: init.method ?? (init.body === undefined ? "GET" : "POST"),
    headers: { "content-type": "application/json", "x-forwarded-for": "10.0.0.3", ...(init.headers ?? {}) },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
const bearer = (t: string) => ({ authorization: `Bearer ${t}` });
const cookieOf = (res: Response) => /ae_session=([^;]*)/.exec(res.headers.get("set-cookie") ?? "")?.[1];
const PASSWORD = "correct horse battery";

async function fresh() {
  process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), "aetheris-admin-"));
  process.env.SECRET_KEY = "admin-test-secret-".padEnd(48, "x");
  process.env.PUBLIC_URL = "https://aetheris.example";
  process.env.AETHERIS_API_URL = "http://backend.test:8787";
  process.env.AETHERIS_APP_TOKEN = "app-token";
  (await import("@/lib/db")).resetDb();
  (await import("@/lib/ratelimit")).resetLimits();
  jar.cookie = undefined;
  vi.stubGlobal("fetch", async (url: string | URL) => {
    const u = String(url);
    const body = /\/app\/v1\/threads(\?|$)/.test(u) ? { threads: [{ id: "main", kind: "aetheris" }] } : /\/app\/v1\/info$/.test(u) ? { version: "0.4.1", voice: { tts: true, provider: "kokoro" }, discord: true } : { ok: true };
    return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  });
  const setup = await (await import("@/app/api/auth/setup/route")).POST(req("/api/auth/setup", { body: { name: "Ari", password: PASSWORD } }));
  jar.cookie = cookieOf(setup);
}

/** Pairs a desktop through the owner's browser; leaves the browser cookie in place. */
async function pair(name = "Laptop") {
  const { POST } = await import("@/app/api/devices/route");
  const c = await (await POST(req("/api/devices", { body: { action: "pair", name, kind: "desktop" } }))).json();
  const saved = jar.cookie;
  jar.cookie = undefined;
  const r = await (await import("@/app/api/device/pair/route")).POST(req("/api/device/pair", { body: { code: c.code, kind: "desktop" } }));
  jar.cookie = saved;
  expect(r.status).toBe(200);
  return (await r.json()) as { token: string; device: { id: number; scopes: string[] } };
}

/** A desktop holding `admin` (granted directly, as after the owner's passkey). The browser cookie is dropped. */
async function adminDevice() {
  const d = await pair();
  (await import("@/lib/devices")).setScopes(d.device.id, ["chat", "status", "notify", "admin"]);
  jar.cookie = undefined;
  return d;
}

const routes = async () => ({
  devices: await import("@/app/api/devices/route"),
  guests: await import("@/app/api/guests/route"),
  audit: await import("@/app/api/audit/route"),
  instance: await import("@/app/api/owner/instance/route"),
});

const api = async (p: string, headers: Record<string, string>) => {
  const m = await import("@/app/api/a/[...path]/route");
  return m.GET(req(`/api/a/${p}`, { headers }), { params: Promise.resolve({ path: p.split("?")[0].split("/") }) });
};

describe("the admin scope", () => {
  beforeEach(fresh);
  afterEach(() => vi.unstubAllGlobals());

  it("is sensitive, known, and never a default", async () => {
    const s = await import("@/lib/scopes");
    expect(s.SCOPES).toContain("admin");
    expect(s.SENSITIVE).toContain("admin");
    expect(s.DEFAULT_SCOPES).not.toContain("admin");
    expect(s.SCOPE_TEXT.admin).toMatch(/Owner settings/);
    expect((await pair()).device.scopes).not.toContain("admin");
  });

  it("a device without admin gets 403 {scope: admin} on every owner admin route", async () => {
    const d = await pair();
    jar.cookie = undefined;
    const r = await routes();
    const h = bearer(d.token);
    const calls: [string, Promise<Response>][] = [
      ["GET devices", r.devices.GET(req("/api/devices", { headers: h }))],
      ["POST devices", r.devices.POST(req("/api/devices", { headers: h, body: { action: "pair", kind: "desktop" } }))],
      ["GET guests", r.guests.GET(req("/api/guests", { headers: h }))],
      ["POST guests", r.guests.POST(req("/api/guests", { headers: h, body: { action: "create", name: "G" } }))],
      ["GET audit", r.audit.GET(req("/api/audit", { headers: h }))],
      ["GET instance", r.instance.GET(req("/api/owner/instance", { headers: h }))],
    ];
    for (const [what, p] of calls) {
      const res = await p;
      expect(res.status, what).toBe(403);
      expect((await res.json()).scope, what).toBe("admin");
    }
    // A bad or revoked token: 401. No cookie at all: 401.
    expect((await r.devices.GET(req("/api/devices", { headers: bearer("adv_nope") }))).status).toBe(401);
    expect((await r.instance.GET(req("/api/owner/instance"))).status).toBe(401);
  });

  it("a device with admin reads devices, guests, the audit log and the instance facts", async () => {
    const d = await adminDevice();
    const r = await routes();
    const h = bearer(d.token);
    const dv = await r.devices.GET(req("/api/devices", { headers: h }));
    expect(dv.status).toBe(200);
    const list = (await dv.json()).devices as Record<string, unknown>[];
    expect(list.map((x) => x.id)).toContain(d.device.id);
    // No token or token hash ever leaves in the list.
    expect(JSON.stringify(list)).not.toContain(d.token);
    expect(Object.keys(list[0])).not.toContain("token_hash");
    expect((await r.guests.GET(req("/api/guests", { headers: h }))).status).toBe(200);
    expect((await r.audit.GET(req("/api/audit", { headers: h }))).status).toBe(200);
    const csv = await r.audit.GET(req("/api/audit?format=csv", { headers: h }));
    expect(csv.headers.get("content-type")).toMatch(/text\/csv/);
    const inst = await r.instance.GET(req("/api/owner/instance", { headers: h }));
    expect(inst.status).toBe(200);
    const j = await inst.json();
    expect(j).toMatchObject({ url: "https://aetheris.example", owner: "Ari", backend: { version: "0.4.1", tts: true, provider: "kokoro", discord: true }, passkeys: [], totp: false, recoveryLeft: 0 });
    expect(typeof j.version).toBe("string");
  });

  it("the owner's browser keeps every admin route; the instance facts list passkeys without secrets", async () => {
    const r = await routes();
    const db = await import("@/lib/db");
    db.run("INSERT INTO passkeys (id, name, public_key, counter, transports, created_at, last_used) VALUES (?, ?, ?, 0, '', 5, 6)", "cred-1", "YubiKey", Buffer.from("secret-public-key"));
    expect((await r.devices.GET(req("/api/devices"))).status).toBe(200);
    expect((await r.audit.GET(req("/api/audit"))).status).toBe(200);
    const inst = await r.instance.GET(req("/api/owner/instance"));
    expect(inst.status).toBe(200);
    const j = await inst.json();
    expect(j.passkeys).toEqual([{ id: "cred-1", name: "YubiKey", created_at: 5, last_used: 6 }]);
  });

  it("a device with admin can pair, revoke, set expiry and remove scopes, audited as device:<id>", async () => {
    const other = await pair("Other");
    const d = await adminDevice();
    const { POST } = await import("@/app/api/devices/route");
    const h = bearer(d.token);
    const p = await POST(req("/api/devices", { headers: h, body: { action: "pair", kind: "desktop", name: "Second" } }));
    expect(p.status).toBe(200);
    expect((await p.json()).code).toMatch(/^\w{8}$/);
    const ex = await POST(req("/api/devices", { headers: h, body: { action: "expiry", id: other.device.id, ttlDays: 30 } }));
    expect((await ex.json()).device.expires_at).toBeGreaterThan(0);
    // from a device an expiry only gets shorter: never longer, never removed (its own included)
    expect((await POST(req("/api/devices", { headers: h, body: { action: "expiry", id: other.device.id, ttlDays: 60 } }))).status).toBe(403);
    expect((await POST(req("/api/devices", { headers: h, body: { action: "expiry", id: other.device.id, ttlDays: null } }))).status).toBe(403);
    expect((await POST(req("/api/devices", { headers: h, body: { action: "expiry", id: other.device.id, ttlDays: 7 } }))).status).toBe(200);
    const rm = await POST(req("/api/devices", { headers: h, body: { action: "scopes", id: other.device.id, scopes: ["status"] } }));
    expect(rm.status).toBe(200);
    expect((await rm.json()).device.scopes).toEqual(["status"]);
    expect((await (await POST(req("/api/devices", { headers: h, body: { action: "revoke", id: other.device.id } }))).json()).ok).toBe(true);
    expect((await api("threads", bearer(other.token))).status).toBe(401);
    const { all } = await import("@/lib/db");
    const rows = all<{ action: string; actor: string | null; detail: string }>("SELECT action, actor, detail FROM audit WHERE action LIKE 'device.%' ORDER BY id");
    for (const a of ["device.pair_code", "device.expiry", "device.scopes", "device.revoked"]) {
      expect(rows.find((x) => x.action === a && x.actor === `device:${d.device.id}`), a).toBeTruthy();
    }
    // No token appears in any audit row.
    expect(JSON.stringify(all("SELECT * FROM audit"))).not.toMatch(/adv_|agt_/);
  });

  it("no device can add admin or exec to any device, itself included, even with the owner's password", async () => {
    const other = await pair("Other");
    const d = await adminDevice();
    const { POST } = await import("@/app/api/devices/route");
    const { getDevice } = await import("@/lib/devices");
    const h = bearer(d.token);
    for (const [id, scopes] of [
      [d.device.id, ["chat", "status", "notify", "admin", "exec"]],
      [other.device.id, ["chat", "status", "notify", "admin"]],
      [other.device.id, ["chat", "status", "notify", "exec"]],
      [other.device.id, ["chat", "status", "notify", "context", "ui", "phone"]],
    ] as const) {
      const res = await POST(req("/api/devices", { headers: h, body: { action: "scopes", id, scopes, password: PASSWORD } }));
      expect(res.status).toBe(403);
      expect((await res.json()).reauth).toBe(true);
    }
    expect(getDevice(d.device.id)?.scopes).toEqual(["chat", "status", "notify", "admin"]);
    expect(getDevice(other.device.id)?.scopes).toEqual(["chat", "status", "notify"]);
    // The owner's browser still grants it, with the password (no passkey on this instance).
    jar.cookie = cookieOf(await (await import("@/app/api/auth/login/route")).POST(req("/api/auth/login", { body: { password: PASSWORD } })));
    expect(jar.cookie).toBeTruthy();
    expect((await POST(req("/api/devices", { body: { action: "scopes", id: other.device.id, scopes: ["chat", "status", "notify", "admin"] } }))).status).toBe(403);
    const ok = await POST(req("/api/devices", { body: { action: "scopes", id: other.device.id, scopes: ["chat", "status", "notify", "admin"], password: PASSWORD } }));
    expect(ok.status).toBe(200);
    expect((await ok.json()).device.scopes).toContain("admin");
  });

  it("guests: an admin device passes the fresh check; a browser still needs it", async () => {
    const d = await adminDevice();
    const r = await routes();
    const h = bearer(d.token);
    const c = await r.guests.POST(req("/api/guests", { headers: h, body: { action: "create", name: "Guest", agents: ["launcher"] } }));
    expect(c.status).toBe(200);
    const cj = await c.json();
    expect(cj.invite.url).toMatch(/\/invite\//);
    expect((await r.guests.POST(req("/api/guests", { headers: h, body: { action: "rules", id: cj.id, rules: "be kind" } }))).status).toBe(200);
    const t = await r.guests.POST(req("/api/guests", { headers: h, body: { action: "token-create", id: cj.id, name: "Their Claude", agents: null } }));
    expect(t.status).toBe(200);
    const tok = (await t.json()).token as string;
    expect(tok).toMatch(/^agt_/);
    // Shown once: never in the state, the audit log or a later read.
    expect(JSON.stringify(await (await r.guests.GET(req("/api/guests", { headers: h }))).json())).not.toContain(tok);
    const audit = await (await r.audit.GET(req("/api/audit", { headers: h }))).json();
    expect(JSON.stringify(audit)).not.toContain(tok);
    expect(JSON.stringify(audit)).not.toContain(cj.invite.url.split("/invite/")[1]);
    expect(audit.rows.find((x: { action: string }) => x.action === "guest.token_created").actor).toBe(`device:${d.device.id}`);
    expect(audit.rows.find((x: { action: string }) => x.action === "guest.created").actor).toBe(`device:${d.device.id}`);
    // The owner's browser without a recent re-auth: still 403 {reauth}.
    jar.cookie = cookieOf(await (await import("@/app/api/auth/login/route")).POST(req("/api/auth/login", { body: { password: PASSWORD } })));
    const b = await r.guests.POST(req("/api/guests", { body: { action: "rules", id: cj.id, rules: "x" } }));
    expect(b.status).toBe(403);
    expect((await b.json()).reauth).toBe(true);
  });

  it("requireFresh: a Bearer token passes only for a device holding admin", async () => {
    const d = await pair();
    const { requireFresh } = await import("@/lib/fresh");
    // Even with the owner's browser cookie alongside, a non-admin device token is refused.
    expect((await requireFresh(req("/x", { headers: bearer(d.token) })))?.status).toBe(403);
    expect((await requireFresh(req("/x", { headers: bearer("agt_whatever") })))?.status).toBe(403);
    (await import("@/lib/devices")).setScopes(d.device.id, ["admin"]);
    expect(await requireFresh(req("/x", { headers: bearer(d.token) }))).toBeNull();
  });

  it("threads?shares=1 (or the old rooms=1) from a device marks agents shared with guests; no rooms; without it, the plain list", async () => {
    const d = await pair();
    jar.cookie = undefined;
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ threads: [{ id: "main", kind: "main" }, { id: "project:cei", kind: "project", project: "cei" }, { id: "project:other", kind: "project", project: "other" }] }), { status: 200, headers: { "content-type": "application/json" } }));
    const g = (await import("@/lib/guests")).createGuest("Andrew");
    (await import("@/lib/grants")).setGuestAgents(g.id, ["cei"]);
    const plain = await (await api("threads", bearer(d.token))).json();
    expect(plain.threads.some((t: { shared_with?: string[] }) => t.shared_with)).toBe(false);
    for (const q of ["threads?shares=1", "threads?rooms=1"]) {
      const marked = await (await api(q, bearer(d.token))).json();
      expect(marked.threads.map((t: { id: string; shared_with?: string[] }) => [t.id, t.shared_with ?? null])).toEqual([["main", null], ["project:cei", ["Andrew"]], ["project:other", null]]);
    }
  });

  it("the proxy lets a Bearer token reach the admin handlers; without one, the cookie gate stands", async () => {
    const { proxy } = await import("@/proxy");
    const at = (p: string, h: Record<string, string> = {}) => proxy(new NextRequest(`http://aetheris.test${p}`, { headers: h }));
    for (const p of ["/api/devices", "/api/guests", "/api/audit", "/api/owner/instance"]) {
      expect((await at(p, bearer("adv_x"))).status, p).toBe(200);
      expect((await at(p)).status, p).toBe(401);
    }
    // Account changes stay browser-only.
    expect((await at("/api/account", bearer("adv_x"))).status).toBe(401);
  });
});
