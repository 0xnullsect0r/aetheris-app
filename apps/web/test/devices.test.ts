// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
// Device kinds, scopes, expiry, rotation and the device channel routes (docs/protocol.md, "Devices").
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const jar = vi.hoisted(() => ({ cookie: undefined as string | undefined }));
// web-push: record which endpoints a push went to (lib/push.ts), instead of sending.
const pushed = vi.hoisted(() => [] as string[]);
vi.mock("web-push", () => ({
  default: {
    generateVAPIDKeys: () => ({ publicKey: "BPub", privateKey: "priv" }),
    sendNotification: async (sub: { endpoint: string }) => {
      pushed.push(sub.endpoint);
      return {};
    },
  },
}));

vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (name: string) => (jar.cookie && name === "ae_session" ? { name, value: jar.cookie } : undefined) }),
  headers: async () => new Headers(),
}));

const req = (url: string, init: { body?: unknown; method?: string; headers?: Record<string, string>; raw?: BodyInit } = {}) =>
  new Request(`http://aetheris.test${url}`, {
    method: init.method ?? (init.body === undefined && init.raw === undefined ? "GET" : "POST"),
    headers: { "content-type": "application/json", "x-forwarded-for": "10.0.0.2", ...(init.headers ?? {}) },
    body: init.raw ?? (init.body === undefined ? undefined : JSON.stringify(init.body)),
  });
const bearer = (t: string) => ({ authorization: `Bearer ${t}` });
const cookieOf = (res: Response) => /ae_session=([^;]*)/.exec(res.headers.get("set-cookie") ?? "")?.[1];

/** What reached the backend: the last fetch. */
const sent: { url?: string; init?: RequestInit } = {};

async function fresh() {
  process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), "aetheris-dev-"));
  process.env.SECRET_KEY = "devices-test-secret-".padEnd(48, "x");
  process.env.PUBLIC_URL = "https://aetheris.example";
  process.env.AETHERIS_API_URL = "http://backend.test:8787";
  process.env.AETHERIS_APP_TOKEN = "app-token";
  (await import("@/lib/db")).resetDb();
  (await import("@/lib/ratelimit")).resetLimits();
  jar.cookie = undefined;
  vi.stubGlobal("fetch", async (url: string | URL, init?: RequestInit) => {
    sent.url = String(url);
    sent.init = init;
    return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "content-type": "application/json" } });
  });
  const setup = await (await import("@/app/api/auth/setup/route")).POST(req("/api/auth/setup", { body: { name: "Ari", password: "correct horse battery" } }));
  jar.cookie = cookieOf(setup);
}

async function pair(kind?: "android" | "wear" | "desktop", ttlDays?: number) {
  const { POST } = await import("@/app/api/devices/route");
  const c = await (await POST(req("/api/devices", { body: { action: "pair", name: kind === "desktop" ? "Laptop" : "Pixel", kind, ttlDays } }))).json();
  const saved = jar.cookie;
  jar.cookie = undefined;
  const r = await (await import("@/app/api/device/pair/route")).POST(req("/api/device/pair", { body: { code: c.code, kind } }));
  jar.cookie = saved;
  expect(r.status).toBe(200);
  return (await r.json()) as { token: string; device: { id: number; kind: string; scopes: string[]; expires_at: number | null } };
}

const api = async (p: string, init: Parameters<typeof req>[1] = {}) => {
  const m = await import("@/app/api/a/[...path]/route");
  const method = (init.method ?? (init.body === undefined && init.raw === undefined ? "GET" : "POST")) as "GET" | "POST" | "PUT";
  return m[method](req(`/api/a/${p}`, init), { params: Promise.resolve({ path: p.split("?")[0].split("/") }) });
};

describe("devices: kinds and scopes", () => {
  beforeEach(fresh);
  afterEach(() => vi.unstubAllGlobals());

  it("a desktop pairs with chat, status and notify; exec and context are not defaults", async () => {
    const d = await pair("desktop");
    expect(d.device.kind).toBe("desktop");
    expect(d.device.scopes).toEqual(["chat", "status", "notify"]);
    const p = await pair();
    expect(p.device.kind).toBe("android");
  });

  it("each forwarded route needs its scope; the owner's browser has them all", async () => {
    const d = await pair("desktop");
    const { setScopes } = await import("@/lib/devices");
    setScopes(d.device.id, ["status"]);
    jar.cookie = undefined;
    expect((await api("threads", { headers: bearer(d.token) })).status).toBe(200);
    expect(sent.init?.headers).toMatchObject({ "x-aetheris-device-kind": "desktop", "x-aetheris-device-scopes": "status" });
    await api("threads", { headers: { ...bearer(d.token), "user-agent": "Mozilla/5.0 (Linux; Android 16) Mobile" } });
    expect(sent.init?.headers).toMatchObject({ "x-aetheris-client-user-agent": "Mozilla/5.0 (Linux; Android 16) Mobile" });
    const r = await api("threads/main/messages", { headers: bearer(d.token), body: { text: "hi" } });
    expect(r.status).toBe(403);
    expect((await r.json()).scope).toBe("chat");
    expect((await api("usage/priority", { headers: bearer(d.token), method: "PUT", body: { projects: [] } })).status).toBe(403);
    setScopes(d.device.id, ["status", "chat"]);
    expect((await api("usage/priority", { headers: bearer(d.token), method: "PUT", body: { projects: [] } })).status).toBe(200);
    expect(sent.url).toBe("http://backend.test:8787/app/v1/usage/priority");
    expect(sent.init?.method).toBe("PUT");
    expect((await api("usage", { headers: bearer(d.token) })).status).toBe(200);
    // The device channel is never reachable through /api/a.
    expect((await api("device/channel", { headers: bearer(d.token) })).status).toBe(404);
  });

  it("granting exec or context needs a reauth (password without a passkey); removing doesn't", async () => {
    const d = await pair("desktop");
    const { POST } = await import("@/app/api/devices/route");
    const opts = await (await POST(req("/api/devices", { body: { action: "reauth-options" } }))).json();
    expect(opts.password).toBe(true);
    const no = await POST(req("/api/devices", { body: { action: "scopes", id: d.device.id, scopes: ["chat", "status", "notify", "exec"] } }));
    expect(no.status).toBe(403);
    const yes = await POST(req("/api/devices", { body: { action: "scopes", id: d.device.id, scopes: ["chat", "status", "notify", "exec", "context"], password: "correct horse battery" } }));
    expect(yes.status).toBe(200);
    expect((await yes.json()).device.scopes).toEqual(["chat", "status", "notify", "exec", "context"]);
    // ui (drive the eDEX interface) is granted the same way.
    expect((await POST(req("/api/devices", { body: { action: "scopes", id: d.device.id, scopes: ["chat", "status", "notify", "exec", "context", "ui"] } }))).status).toBe(403);
    const ui = await POST(req("/api/devices", { body: { action: "scopes", id: d.device.id, scopes: ["chat", "status", "notify", "exec", "context", "ui"], password: "correct horse battery" } }));
    expect((await ui.json()).device.scopes).toContain("ui");
    const less = await POST(req("/api/devices", { body: { action: "scopes", id: d.device.id, scopes: ["chat", "status"] } }));
    expect((await less.json()).device.scopes).toEqual(["chat", "status"]);
  });

  it("an expired token stops working; rotation replaces the token and keeps the span", async () => {
    const d = await pair("desktop", 30);
    expect(d.device.expires_at).toBeGreaterThan(Date.now() / 1000 + 29 * 86400);
    jar.cookie = undefined;
    const rot = await (await import("@/app/api/device/rotate/route")).POST(req("/api/device/rotate", { headers: bearer(d.token), body: {} }));
    const r = await rot.json();
    expect(r.token).toMatch(/^adv_/);
    expect((await api("threads", { headers: bearer(d.token) })).status).toBe(401);
    expect((await api("threads", { headers: bearer(r.token) })).status).toBe(200);
    (await import("@/lib/db")).run("UPDATE devices SET expires_at = ? WHERE id = ?", Math.floor(Date.now() / 1000) - 1, d.device.id);
    expect((await api("threads", { headers: bearer(r.token) })).status).toBe(401);
  });

  it("the channel reports caps, marks the device online, and forwards with its identity", async () => {
    const d = await pair("desktop");
    vi.stubGlobal("fetch", async (url: string | URL, init?: RequestInit) => {
      sent.url = String(url);
      sent.init = init;
      return new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode(": hello\n\n")); } }), { status: 200, headers: { "content-type": "text/event-stream" } });
    });
    const { GET } = await import("@/app/api/device/channel/route");
    const saved = jar.cookie;
    jar.cookie = undefined;
    const res = await GET(req("/api/device/channel?caps=exec,screenshot,bogus,notify,ui", { headers: bearer(d.token) }));
    expect(res.status).toBe(200);
    expect(sent.url).toBe("http://backend.test:8787/app/v1/device/channel");
    expect(sent.init?.headers).toMatchObject({ "x-aetheris-device-id": String(d.device.id), "x-aetheris-device-caps": "exec screenshot notify ui" });
    const { isOnline, listDevicesWithPresence } = await import("@/lib/devices");
    expect(isOnline(d.device.id)).toBe(true);
    expect(listDevicesWithPresence().find((x) => x.id === d.device.id)?.caps).toEqual(["exec", "screenshot", "notify", "ui"]);
    await res.body!.cancel();
    expect(isOnline(d.device.id)).toBe(false);
    // Removing the device closes an open channel within the recheck interval.
    process.env.DEVICE_RECHECK_MS = "50";
    const again = await GET(req("/api/device/channel?caps=exec", { headers: bearer(d.token) }));
    expect(isOnline(d.device.id)).toBe(true);
    (await import("@/lib/devices")).revokeDevice(d.device.id);
    const r = again.body!.getReader();
    let frames = 0;
    while (!(await r.read()).done) frames++;           // the presence event and the backend's frame,
    expect(frames).toBeGreaterThanOrEqual(1);          // then closed by the recheck
    expect(isOnline(d.device.id)).toBe(false);
    delete process.env.DEVICE_RECHECK_MS;
    jar.cookie = saved;
    // A browser can't open a device channel.
    expect((await GET(req("/api/device/channel"))).status).toBe(401);
  });

  it("uploads: PDF and text pass to the backend, stt takes audio, others are refused", async () => {
    const d = await pair("desktop");
    jar.cookie = undefined;
    const h = (type: string) => ({ ...bearer(d.token), "content-type": type, "x-filename": "notes.md" });
    expect((await api("attachments", { headers: h("application/pdf"), raw: "%PDF-1.4 test" })).status).toBe(200);
    expect((await api("attachments", { headers: h("text/plain"), raw: "clipboard text" })).status).toBe(200);
    expect((await api("attachments", { headers: h("application/x-msdownload"), raw: "MZ" })).status).toBe(415);
    expect((await api("stt", { headers: h("audio/ogg"), raw: "OggS" })).status).toBe(200);
    expect(sent.url).toBe("http://backend.test:8787/app/v1/stt");
    expect((await api("stt", { headers: h("text/plain"), raw: "x" })).status).toBe(415);
  });
});

describe("presence across clients (routes)", () => {
  beforeEach(async () => {
    await fresh();
    (await import("@/lib/presence")).resetPresence();
    pushed.length = 0;
  });
  afterEach(() => vi.unstubAllGlobals());

  const presence = async (init: NonNullable<Parameters<typeof req>[1]>) => {
    const m = await import("@/app/api/device/presence/route");
    const r = init.body === undefined ? await m.GET(req("/api/device/presence", init)) : await m.POST(req("/api/device/presence", init));
    return { status: r.status, body: await r.json() };
  };

  it("whichever client is active holds the others: phone ↔ desktop ↔ web", async () => {
    const phone = await pair();
    const desk = await pair("desktop");
    const browserCookie = jar.cookie;
    jar.cookie = undefined;
    // Nothing reported: nobody holds.
    expect((await presence({ headers: bearer(desk.token) })).body.hold).toBe(false);
    // The phone app comes to the foreground.
    const a = await presence({ headers: bearer(phone.token), body: { client: "android", active: true } });
    expect(a.body).toMatchObject({ ok: true, hold: false });
    expect(a.body.pushes_held_until).toBeGreaterThan(Date.now() / 1000);
    const d = await presence({ headers: bearer(desk.token) });
    expect(d.body.hold).toBe(true);                                   // the desktop holds its toasts
    expect(d.body.active).toEqual([expect.objectContaining({ client: "android", kind: "android", device_id: phone.device.id, self: false })]);
    // The phone goes to the background: released at once.
    await presence({ headers: bearer(phone.token), body: { client: "android", active: false } });
    expect((await presence({ headers: bearer(desk.token) })).body.hold).toBe(false);
    // The web tab in use (the owner's session, no token) holds phone and desktop.
    jar.cookie = browserCookie;
    const w = await presence({ body: { client: "web", active: true } });
    expect(w.body.hold).toBe(false);
    jar.cookie = undefined;
    expect((await presence({ headers: bearer(phone.token) })).body.hold).toBe(true);
    expect((await presence({ headers: bearer(desk.token) })).body.hold).toBe(true);
    // A closing tab's sendBeacon (text/plain body) releases.
    jar.cookie = browserCookie;
    const m = await import("@/app/api/device/presence/route");
    const beacon = await m.POST(new Request("http://aetheris.test/api/device/presence", { method: "POST", headers: { "content-type": "text/plain;charset=UTF-8" }, body: JSON.stringify({ client: "web", active: false }) }));
    expect(beacon.status).toBe(200);
    jar.cookie = undefined;
    expect((await presence({ headers: bearer(phone.token) })).body.hold).toBe(false);
  });

  it("server pushes skip exactly the held devices", async () => {
    const phone = await pair();
    const desk = await pair("desktop");
    const { run } = await import("@/lib/db");
    run("UPDATE devices SET push_endpoint = 'https://push.test/phone', push_p256dh = 'k', push_auth = 'a' WHERE id = ?", phone.device.id);
    const { sendToDevices } = await import("@/lib/push");
    const payload = { kind: "message", thread: "main", title: "Aetheris", body: "hi" } as never;
    expect(await sendToDevices(payload)).toBe(1);                      // no presence: pushed
    jar.cookie = undefined;
    await presence({ headers: bearer(desk.token), body: { client: "edex", active: true } });
    expect(await sendToDevices(payload)).toBe(0);                      // the desktop is active: held
    await presence({ headers: bearer(desk.token), body: { client: "edex", active: false } });
    await presence({ headers: bearer(phone.token), body: { client: "android", active: true } });
    expect(await sendToDevices(payload)).toBe(1);                      // only the phone itself is active: not held
    expect(pushed).toEqual(["https://push.test/phone", "https://push.test/phone"]);
  });

  it("refuses a bad body, a browser without a session, and a device without the status scope", async () => {
    const desk = await pair("desktop");
    jar.cookie = undefined;
    expect((await presence({ headers: bearer(desk.token), body: { client: "edex" } })).status).toBe(422);
    expect((await presence({ body: { client: "web", active: true } })).status).toBe(401);
    (await import("@/lib/devices")).setScopes(desk.device.id, ["chat"]);
    expect((await presence({ headers: bearer(desk.token), body: { client: "edex", active: true } })).status).toBe(403);
  });

  it("the device channel carries a presence event now and whenever the hold changes", async () => {
    const phone = await pair();
    const desk = await pair("desktop");
    vi.stubGlobal("fetch", async () => new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode(": hello\n\n")); } }), { status: 200, headers: { "content-type": "text/event-stream" } }));
    jar.cookie = undefined;
    const { GET } = await import("@/app/api/device/channel/route");
    const res = await GET(req("/api/device/channel?caps=notify", { headers: bearer(desk.token) }));
    const r = res.body!.getReader();
    const text = async () => new TextDecoder().decode((await r.read()).value);
    const first = await text();
    expect(first).toContain("event: presence");
    expect(first).toContain('"hold":false');
    await presence({ headers: bearer(phone.token), body: { client: "android", active: true } });
    let got = "";
    for (let i = 0; i < 3 && !got.includes("event: presence"); i++) got += await text();
    expect(got).toContain('"hold":true');
    await r.cancel();
  });
});
