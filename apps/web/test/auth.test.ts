// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const jar = vi.hoisted(() => ({ cookie: undefined as string | undefined }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (name: string) => (jar.cookie && name === "ae_session" ? { name, value: jar.cookie } : undefined) }),
  headers: async () => new Headers(),
}));

const req = (url: string, body?: unknown, headers: Record<string, string> = {}) =>
  new Request(`http://aetheris.test${url}`, { method: body === undefined ? "GET" : "POST", headers: { "content-type": "application/json", "x-forwarded-for": "10.0.0.1", ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
const cookieOf = (res: Response, name = "ae_session") => new RegExp(`${name}=([^;]*)`).exec(res.headers.get("set-cookie") ?? "")?.[1];

async function fresh() {
  process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), "aetheris-auth-"));
  process.env.SECRET_KEY = "auth-test-secret-".padEnd(48, "x");
  process.env.PUBLIC_URL = "https://aetheris.example";
  delete process.env.SETUP_TOKEN;
  (await import("@/lib/db")).resetDb();
  (await import("@/lib/ratelimit")).resetLimits();
  jar.cookie = undefined;
}

describe("one owner per instance", () => {
  beforeEach(fresh);

  it("setup makes the owner once and signs them in; a second setup is refused", async () => {
    const { POST } = await import("@/app/api/auth/setup/route");
    const r = await POST(req("/api/auth/setup", { name: "Ari", password: "correct horse battery" }));
    expect(r.status).toBe(200);
    expect(cookieOf(r)).toBeTruthy();
    const again = await POST(req("/api/auth/setup", { name: "Eve", password: "another long password" }));
    expect(again.status).toBe(409);
    expect((await import("@/lib/owner")).getOwner()?.name).toBe("Ari");
  });

  it("SETUP_TOKEN, when set, is required", async () => {
    process.env.SETUP_TOKEN = "s3cret-token";
    const { POST } = await import("@/app/api/auth/setup/route");
    expect((await POST(req("/api/auth/setup", { name: "Ari", password: "correct horse battery" }))).status).toBe(403);
    expect((await POST(req("/api/auth/setup", { name: "Ari", password: "correct horse battery", token: "s3cret-token" }))).status).toBe(200);
  });

  it("refuses weak passwords", async () => {
    const { POST } = await import("@/app/api/auth/setup/route");
    expect((await POST(req("/api/auth/setup", { name: "Ari", password: "short" }))).status).toBe(400);
  });

  it("signs in with the password; a wrong one is refused; the session cookie is honoured", async () => {
    await (await import("@/app/api/auth/setup/route")).POST(req("/api/auth/setup", { name: "Ari", password: "correct horse battery" }));
    const { POST } = await import("@/app/api/auth/login/route");
    expect((await POST(req("/api/auth/login", { password: "wrong password!" }))).status).toBe(401);
    const ok = await POST(req("/api/auth/login", { password: "correct horse battery" }));
    expect(ok.status).toBe(200);
    jar.cookie = cookieOf(ok);
    const { currentSession } = await import("@/lib/owner");
    expect((await currentSession())?.owner.name).toBe("Ari");
    // A password change bumps the epoch: the old cookie stops working.
    (await import("@/lib/owner")).bumpEpoch();
    expect(await currentSession()).toBeNull();
  });

  it("with TOTP on, the password gives a pending step that a code finishes once", async () => {
    await (await import("@/app/api/auth/setup/route")).POST(req("/api/auth/setup", { name: "Ari", password: "correct horse battery" }));
    const owner = await import("@/lib/owner");
    const t = await owner.beginTotp();
    const { totpAt } = await import("@/lib/totp");
    const now = Math.floor(Date.now() / 1000);
    expect(owner.confirmTotp(totpAt(t!.secret, now))).toHaveLength(10);
    const login = await (await import("@/app/api/auth/login/route")).POST(req("/api/auth/login", { password: "correct horse battery" }));
    const body = await login.json();
    expect(body.second).toEqual({ totp: true, passkey: false });
    const pending = cookieOf(login, "ae_pending");
    expect(pending).toBeTruthy();
    const second = (await import("@/app/api/auth/login/second/route")).POST;
    const code = totpAt(t!.secret, now + 30);
    const r = await second(req("/api/auth/login/second", { code }, { cookie: `ae_pending=${pending}` }));
    expect(r.status).toBe(200);
    // The same pending step can't be used again.
    expect((await second(req("/api/auth/login/second", { code }, { cookie: `ae_pending=${pending}` }))).status).toBe(401);
  });
});

describe("phones", () => {
  beforeEach(fresh);

  it("a pairing code works once and yields a device token the app API accepts", async () => {
    await (await import("@/app/api/auth/setup/route")).POST(req("/api/auth/setup", { name: "Ari", password: "correct horse battery" }));
    const { createPairCode, deviceFromRequest } = await import("@/lib/devices");
    const { code } = createPairCode("Pixel");
    const pair = (await import("@/app/api/device/pair/route")).POST;
    const r = await pair(req("/api/device/pair", { code: code.toLowerCase().slice(0, 4) + "-" + code.slice(4), name: "Pixel 10" }));
    expect(r.status).toBe(200);
    const b = await r.json();
    expect(b.token).toMatch(/^adv_/);
    expect(b.instance.url).toBe("https://aetheris.example");
    expect((await pair(req("/api/device/pair", { code }))).status).toBe(401);
    expect(deviceFromRequest(req("/api/a/threads", undefined, { authorization: `Bearer ${b.token}` }))?.name).toBe("Pixel 10");
    expect(deviceFromRequest(req("/api/a/threads", undefined, { authorization: "Bearer adv_nope" }))).toBeNull();
    const { requireCaller } = await import("@/lib/auth");
    const c = await requireCaller(req("/api/a/threads", undefined, { authorization: "Bearer adv_nope" }));
    expect(c instanceof Response && c.status).toBe(401);
  });

  it("setting a phone's watch up again replaces its previous watch device, and clears legacy duplicates", async () => {
    await (await import("@/app/api/auth/setup/route")).POST(req("/api/auth/setup", { name: "Ari", password: "correct horse battery" }));
    const { createDevice, listDevices } = await import("@/lib/devices");
    const phone = createDevice("Pixel 11 Pro XL");
    const other = createDevice("Tablet");
    // Two watches paired before parent_id existed (same name, no parent), and an unrelated device.
    createDevice("Pixel 11 Pro XL watch");
    createDevice("Pixel 11 Pro XL watch");
    const codeFor = (await import("@/app/api/device/pair-code/route")).POST;
    const pair = (await import("@/app/api/device/pair/route")).POST;
    const setUpWatch = async (by: string) => {
      const c = await (await codeFor(req("/api/device/pair-code", {}, { authorization: `Bearer ${by}` }))).json();
      const r = await pair(req("/api/device/pair", { code: c.code, name: "Pixel 11 Pro XL watch" }));
      expect(r.status).toBe(200);
      return (await r.json()).token as string;
    };
    await setUpWatch(phone.token);
    const second = await setUpWatch(phone.token);
    const names = listDevices().map((d) => d.name).sort();
    expect(names).toEqual(["Pixel 11 Pro XL", "Pixel 11 Pro XL watch", "Tablet"]);
    const { deviceFromRequest } = await import("@/lib/devices");
    expect(deviceFromRequest(req("/api/a/threads", undefined, { authorization: `Bearer ${second}` }))?.name).toBe("Pixel 11 Pro XL watch");
    // Another phone's watch is its own.
    const c = await (await codeFor(req("/api/device/pair-code", { name: "Tablet watch" }, { authorization: `Bearer ${other.token}` }))).json();
    expect((await pair(req("/api/device/pair", { code: c.code }))).status).toBe(200);
    expect(listDevices().length).toBe(4);
  });

  it("settings default to voice and dictation off, and only known keys are stored", async () => {
    const { getSettings, setSettings } = await import("@/lib/db");
    expect(getSettings()).toEqual({ voiceReplies: false, dictation: false, showThinking: false, notifyQuestions: true, notifyMessages: true, notifyMilestones: true });
    expect(setSettings({ voiceReplies: true, evil: 1, dictation: "yes" })).toEqual({ voiceReplies: true, dictation: false, showThinking: false, notifyQuestions: true, notifyMessages: true, notifyMilestones: true });
  });
});
