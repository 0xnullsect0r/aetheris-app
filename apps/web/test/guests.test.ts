// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { mkdtempSync, readdirSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

// The page/handler cookie jar: whatever cookies the test sets (owner's ae_session, guest's ae_guest).
const jar = vi.hoisted(() => ({ cookies: {} as Record<string, string> }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (name: string) => (jar.cookies[name] ? { name, value: jar.cookies[name] } : undefined) }),
  headers: async () => new Headers(),
}));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect:${to}`); } }));

const cookieHeader = () => Object.entries(jar.cookies).map(([k, v]) => `${k}=${v}`).join("; ");
const req = (url: string, body?: unknown, headers: Record<string, string> = {}, method?: string) =>
  new Request(`http://aetheris.test${url}`, {
    method: method ?? (body === undefined ? "GET" : "POST"),
    headers: { "content-type": "application/json", "x-forwarded-for": "10.0.0.9", cookie: cookieHeader(), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const cookieOf = (res: Response, name: string) => new RegExp(`${name}=([^;]*)`).exec(res.headers.get("set-cookie") ?? "")?.[1];

async function fresh() {
  process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), "aetheris-guests-"));
  process.env.SECRET_KEY = "guest-test-secret-".padEnd(48, "x");
  process.env.PUBLIC_URL = "https://aetheris.example";
  process.env.AETHERIS_APP_TOKEN = "";
  (await import("@/lib/db")).resetDb();
  (await import("@/lib/ratelimit")).resetLimits();
  jar.cookies = {};
}

/** An owner, a guest granted two agents, and the guest signed in through the invite. */
async function signedInGuest() {
  await (await import("@/app/api/auth/setup/route")).POST(req("/api/auth/setup", { name: "Ari", password: "correct horse battery" }));
  jar.cookies = {};
  const grants = await import("@/lib/grants");
  const guests = await import("@/lib/guests");
  const g = guests.createGuest("Guest A");
  grants.setGuestAgents(g.id, ["launcher", "docker-stack"]);
  grants.setGuestAgents(guests.createGuest("Other").id, ["secret"]);
  const { token } = guests.issueInvite(g.id);
  const { POST } = await import("@/app/api/g/auth/invite/route");
  const ok = await POST(req("/api/g/auth/invite", { token, accept: true }));
  expect(ok.status).toBe(200);
  jar.cookies = { ae_guest: cookieOf(ok, "ae_guest")! };
  return { g, token };
}

describe("guest invites and sign-in", () => {
  beforeEach(fresh);

  it("an invite says who it's for, works once, and signs the guest in", async () => {
    const guests = await import("@/lib/guests");
    const g = guests.createGuest("Guest A");
    (await import("@/lib/grants")).setGuestAgents(g.id, ["launcher", "cei"]);
    const { token } = guests.issueInvite(g.id);
    const { POST } = await import("@/app/api/g/auth/invite/route");
    const info = await POST(req("/api/g/auth/invite", { token }));
    expect(await info.json()).toEqual({ guest: { name: "Guest A" }, agents: ["cei", "launcher"] });
    const ok = await POST(req("/api/g/auth/invite", { token, accept: true }));
    expect(ok.status).toBe(200);
    expect(cookieOf(ok, "ae_guest")).toBeTruthy();
    expect((await POST(req("/api/g/auth/invite", { token, accept: true }))).status).toBe(404);
  });

  it("an expired invite doesn't work; re-issuing replaces the old link", async () => {
    const guests = await import("@/lib/guests");
    const g = guests.createGuest("Guest A");
    const first = guests.issueInvite(g.id);
    const second = guests.issueInvite(g.id);
    expect(guests.inviteGuest(first.token)).toBeNull();
    expect(guests.inviteGuest(second.token)?.id).toBe(g.id);
    const old = guests.issueInvite(g.id, -1);
    expect(guests.inviteGuest(old.token)).toBeNull();
  });

  it("the guest sets a password and signs in with it; /api/g/me shows only their agents", async () => {
    await signedInGuest();
    const pw = await (await import("@/app/api/g/auth/password/route")).POST(req("/api/g/auth/password", { password: "a long guest password" }));
    expect(pw.status).toBe(200);
    jar.cookies = {};
    const login = (await import("@/app/api/g/auth/login/route")).POST;
    expect((await login(req("/api/g/auth/login", { name: "Guest A", password: "wrong password" }))).status).toBe(401);
    const ok = await login(req("/api/g/auth/login", { name: "guest a", password: "a long guest password" }));
    expect(ok.status).toBe(200);
    jar.cookies = { ae_guest: cookieOf(ok, "ae_guest")! };
    const me = await (await import("@/app/api/g/me/route")).GET(req("/api/g/me"));
    const body = await me.json();
    expect(body.guest.name).toBe("Guest A");
    expect(body.agents.map((a: { project: string }) => a.project)).toEqual(["docker-stack", "launcher"]);
    expect(body.backend).not.toBe("ok"); // no orchestrator here: the agents still come, by key
  });

  it("suspending or revoking ends the session at once; a re-issued invite resets credentials", async () => {
    const { g } = await signedInGuest();
    const guests = await import("@/lib/guests");
    const me = (await import("@/app/api/g/me/route")).GET;
    expect((await me(req("/api/g/me"))).status).toBe(200);
    guests.suspendGuest(g.id);
    expect((await me(req("/api/g/me"))).status).toBe(401);
    guests.reactivateGuest(g.id);
    expect((await me(req("/api/g/me"))).status).toBe(401); // the old cookie's generation is gone
    await guests.setGuestPassword(g.id, "another long password");
    guests.revokeGuest(g.id);
    expect(guests.getGuest(g.id)?.has_password).toBe(false);
    expect((await import("@/lib/grants")).guestAgents(g.id)).toEqual([]);
  });

  it("password sign-in: 10 failures against one name lock that name for a while, from any address", async () => {
    await signedInGuest();
    await (await import("@/app/api/g/auth/password/route")).POST(req("/api/g/auth/password", { password: "a long guest password" }));
    jar.cookies = {};
    const login = (await import("@/app/api/g/auth/login/route")).POST;
    for (let i = 0; i < 10; i++) {
      const r = await login(req("/api/g/auth/login", { name: "Guest A", password: "wrong" }, { "x-forwarded-for": `10.1.0.${i}` }));
      expect(r.status).toBe(401);
    }
    // the right password from a fresh address is refused too while the name is locked; other names aren't
    expect((await login(req("/api/g/auth/login", { name: "guest a", password: "a long guest password" }, { "x-forwarded-for": "10.2.0.1" }))).status).toBe(429);
    expect((await login(req("/api/g/auth/login", { name: "Other", password: "wrong" }, { "x-forwarded-for": "10.2.0.2" }))).status).toBe(401);
  }, 20_000);

  it("a guest's session isn't the owner's, and the owner's isn't a guest's", async () => {
    await signedInGuest();
    const { currentSession } = await import("@/lib/owner");
    expect(await currentSession()).toBeNull();
    const login = await (await import("@/app/api/auth/login/route")).POST(req("/api/auth/login", { password: "correct horse battery" }));
    jar.cookies = { ae_session: cookieOf(login, "ae_session")! };
    expect((await (await import("@/app/api/g/me/route")).GET(req("/api/g/me"))).status).toBe(401);
    // the guest cookie's value doesn't verify as an owner session either (own key and audience)
    const { verifySession } = await import("@/lib/jwt");
    const { signGuestSession } = await import("@/lib/guests");
    expect(await verifySession(await signGuestSession({ id: 1, session_gen: 0 }))).toBeNull();
  });
});

/* -------------------------------------------------------------------- the route sweep */

const API = path.resolve(import.meta.dirname, "../app/api");
function routeFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = path.join(dir, f);
    return statSync(p).isDirectory() ? routeFiles(p) : f === "route.ts" ? [p] : [];
  });
}
// Open by design: sign-in, the guests' own API, health, the instance name, the public testers form, pairing with a code.
// groups/: the removed groups API, a fixed 410 for anyone (no data; lib/groups-gone.ts)
const OPEN = [/^g\//, /^auth\//, /^health\//, /^instance\//, /^testers\//, /^device\/pair\//, /^groups\//];
const params = { path: ["threads"], thread: "main", id: "1", agent: "launcher" };

describe("every owner and device route refuses guests and agent tokens", () => {
  beforeEach(fresh);

  it("guest cookie and agt_ token → 401 everywhere outside /api/g and sign-in", async () => {
    const { g } = await signedInGuest();
    const { token } = (await import("@/lib/grants")).createToken(g.id, "Guest A's Claude", null);
    const files = routeFiles(API).map((f) => path.relative(API, f)).filter((f) => !OPEN.some((re) => re.test(f)));
    expect(files.length).toBeGreaterThan(10);
    const failures: string[] = [];
    for (const f of files) {
      const mod = await import(path.join(API, f));
      for (const m of ["GET", "POST", "PUT", "PATCH", "DELETE"]) {
        if (typeof mod[m] !== "function") continue;
        for (const who of ["cookie", "token"] as const) {
          const saved = jar.cookies;
          if (who === "token") jar.cookies = {};
          const r: Response = await mod[m](
            req(`/api/${path.dirname(f)}`, m === "GET" || m === "DELETE" ? undefined : {}, who === "token" ? { authorization: `Bearer ${token}` } : {}, m),
            { params: Promise.resolve(params) },
          );
          jar.cookies = saved;
          if (r.status !== 401) failures.push(`${m} /api/${path.dirname(f)} (${who}) → ${r.status}`);
        }
      }
    }
    expect(failures).toEqual([]);
  });
});
