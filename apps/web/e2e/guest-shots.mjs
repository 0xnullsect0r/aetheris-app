// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
// Screenshots of guests in agents' threads (docs/guests.md), desktop 1440x900 and phone 390x844, against the mock:
//   MOCK_PORT=8797 node scripts/mock-backend.mjs; AETHERIS_API_URL=http://localhost:8797 pnpm dev -p 3100
//   BASE=http://localhost:3100 MOCK=http://localhost:8797 OUT=/tmp/shots node e2e/guest-shots.mjs
// The owner shares two agents with Sam; Sam writes, Sam's Claude writes, the agent pings "To: sam-claude"; a guest
// whose address the orchestrator already has elsewhere shows "Address taken". With PENDING=1 (the mock run with
// MOCK_NO_GUESTS=1) it shoots only Settings → Guests and the guest list in the "Backend update pending" state.
import { mkdirSync } from "node:fs";
import { chromium } from "@playwright/test";

const BASE = process.env.BASE || "http://localhost:3000";
const MOCK = process.env.MOCK || "http://localhost:8787";
const OUT = process.env.OUT || "/tmp/guest-shots";
const PW = process.env.PW || "correct horse battery";
const PENDING = process.env.PENDING === "1";
mkdirSync(OUT, { recursive: true });
const local = (url) => url.replace(/^https?:\/\/[^/]+/, BASE);
const DESK = { viewport: { width: 1440, height: 900 } };
const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
const errors = [];

const browser = await chromium.launch();
const shoot = async (page, name, opts = {}) => {
  await page.waitForTimeout(700);
  await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" });   // the dev indicator
  await page.screenshot({ path: `${OUT}/${name}.png`, ...opts });
  console.log(`${OUT}/${name}.png`);
};
const watch = (p) => {
  p.on("pageerror", (e) => errors.push(String(e)));
  p.on("console", (m) => m.type() === "error" && !/Failed to load resource/.test(m.text()) && errors.push(m.text()));
  return p;
};

async function signInOwner(ctxOpts) {
  const ctx = await browser.newContext(ctxOpts);
  const p = watch(await ctx.newPage());
  await p.goto(`${BASE}/login`);
  if (p.url().includes("/setup")) {
    await p.fill("#name", "Ari");
    await p.fill("#password", PW);
    await p.click("text=Create the owner");
    await p.waitForTimeout(800);
    if (await p.isVisible("text=Later")) await p.click("text=Later");
  } else {
    await p.fill("#password", PW);
    await p.click("form button:has-text('Sign in')");
  }
  await p.waitForURL(/\/chat/, { timeout: 60000 });
  return p;
}
const apiOf = (p) => async (url, body) => {
  const call = () => p.evaluate(async ([u, b]) => {
    const r = await fetch(u, { method: b === undefined ? "GET" : "POST", headers: { "content-type": "application/json" }, body: b === undefined ? undefined : JSON.stringify(b) });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  }, [url, body]);
  let r = await call();
  if (r.status === 403 || r.status === 401) {
    await p.evaluate(async (pw) => fetch("/api/reauth", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ step: "confirm", password: pw }) }), PW);
    r = await call();
  }
  return r;
};
const mock = (path, body) => fetch(`${MOCK}/app/v1/${path}`, { method: "POST", headers: { authorization: "Bearer dev-token", "content-type": "application/json" }, body: JSON.stringify(body) }).then((r) => r.json());

const owner = await signInOwner(DESK);
const api = apiOf(owner);
const run = Date.now().toString(36).slice(-3);

if (PENDING) {
  const g = await api("/api/guests", { action: "create", name: `Pat ${run}`, agents: ["lapboard"] });
  await owner.goto(`${BASE}/settings/guests`);
  await owner.waitForSelector("[data-testid=backend-pending]");
  await shoot(owner, "desk-settings-pending");
  const ph = watch(await (await browser.newContext(PHONE)).newPage());
  await ph.goto(local(g.body.invite.url));
  await ph.click("text=Accept the invite");
  await ph.click("text=Use a password instead").catch(() => {});
  await ph.fill("#gpw", "a long guest password");
  await ph.click("text=Save and continue");
  await ph.waitForURL(/\/g$/, { timeout: 30000 });
  await shoot(ph, "phone-guest-list-pending");
  const op = await signInOwner(PHONE);
  await op.goto(`${BASE}/settings/guests`);
  await op.waitForSelector("[data-testid=backend-pending]");
  await shoot(op, "phone-settings-pending");
} else {
  // the orchestrator already has "lee" for a guest this instance doesn't know: Lee's sync is refused
  await fetch(`${MOCK}/app/v1/guests/9999`, { method: "PUT", headers: { authorization: "Bearer dev-token", "content-type": "application/json" }, body: JSON.stringify({ name: "Lee (elsewhere)", agents: [], addresses: [{ id: "lee", kind: "person", name: "Lee" }] }) });
  const sam = await api("/api/guests", { action: "create", name: "Sam", agents: ["lapboard", "aetheris-app"] });
  await api("/api/guests", { action: "create", name: "Lee", agents: ["infra"] });
  const tok = await api("/api/guests", { action: "token-create", id: sam.body.id, name: "Sam's Claude", agents: null });
  await api("/api/guests", { action: "history", id: sam.body.id, project: "aetheris-app", full: false });
  console.log("token", tok.status, "sam", sam.status);

  // Sam signs in on a phone and writes to lapboard
  const gctx = await browser.newContext(PHONE);
  const g = watch(await gctx.newPage());
  await g.goto(local(sam.body.invite.url));
  await g.click("text=Accept the invite");
  await g.click("text=Use a password instead").catch(() => {});
  await g.fill("#gpw", "a long guest password");
  await g.click("text=Save and continue");
  await g.waitForURL(/\/g$/, { timeout: 30000 });
  await g.goto(`${BASE}/g/lapboard`);
  await g.fill("textarea[aria-label=Message]", "Hello, can you check the launcher build on the Pixel?");
  await g.keyboard.press("Enter");
  await g.waitForSelector(".convo .msg:has-text('Thanks')", { timeout: 15000 });
  // Sam's Claude writes through the MCP, then the agent pings Sam's Claude in its own thread
  const tokenId = tok.body?.id ?? tok.body?.token_id ?? 1;
  await mock("mock/event", { thread: "project:lapboard", data: { role: "user", text: "I ran the launcher tests on Sam's machine: 41 passed, 1 flaky (gesture timeout). Log attached in the next message.", source: "group", actor: { type: "guest_agent", id: tokenId, name: "Sam's Claude", guest_id: sam.body.id }, sender_tag: "Sam's Claude", guest_id: sam.body.id, to: "agent" } });
  await mock("mock/event", { thread: "project:lapboard", data: { role: "assistant", text: "To: sam-claude\nThanks. Could you rerun only the gesture suite with --repeat 5 and send me the timings? That tells me whether it's the device or the test.", actor: { type: "agent", id: "lapboard", name: "lapboard" }, sender_tag: "lapboard (agent)", addresses: ["sam-claude"], to_names: ["Sam's Claude"], guest_id: sam.body.id } });
  await g.waitForTimeout(1500);

  // owner, desktop
  await owner.goto(`${BASE}/chat/project%3Alapboard`);
  await owner.waitForSelector(".dk-row__shared", { timeout: 15000 });
  await owner.waitForSelector("text=gesture suite", { timeout: 15000 });
  await shoot(owner, "desk-owner-thread");
  await owner.goto(`${BASE}/settings/guests`);
  await owner.waitForSelector(`[data-guest="${sam.body.id}"]`);
  await owner.locator(`[data-guest="${sam.body.id}"] details[data-grant]`).first().evaluate((d) => { d.open = true; });
  await shoot(owner, "desk-settings-guests", { fullPage: true });

  // owner, phone
  const op = await signInOwner(PHONE);
  await op.goto(`${BASE}/chat`);
  await op.waitForTimeout(1500);
  await shoot(op, "phone-owner-sidebar");
  await op.goto(`${BASE}/chat/project%3Alapboard`);
  await op.waitForSelector("text=gesture suite", { timeout: 15000 });
  await shoot(op, "phone-owner-thread");
  await op.goto(`${BASE}/settings/guests`);
  await op.waitForSelector(`[data-guest="${sam.body.id}"]`);
  await op.locator(`[data-guest="${sam.body.id}"] details[data-grant]`).first().evaluate((d) => { d.open = true; });
  await shoot(op, "phone-settings-guests", { fullPage: true });

  // guest, phone
  await g.goto(`${BASE}/g`);
  await g.waitForSelector("nav.rail a.tlink");
  await shoot(g, "phone-guest-list");
  await g.goto(`${BASE}/g/lapboard`);
  await g.waitForSelector(".convo >> text=gesture suite", { timeout: 15000 });
  await shoot(g, "phone-guest-thread");
  await g.click("textarea[aria-label=Message]");
  await g.fill("textarea[aria-label=Message]", "To: lapboard — I'll rerun it tonight.");
  await shoot(g, "phone-guest-composer");
  await g.goto(`${BASE}/g/old-group/lapboard`);
  await g.waitForTimeout(1000);
  console.log("old link →", g.url());
  await shoot(g, "phone-guest-old-link");

  // guest, desktop
  const gd = watch(await (await browser.newContext({ ...DESK, storageState: await gctx.storageState() })).newPage());
  await gd.goto(`${BASE}/g`);
  await gd.waitForSelector("nav.rail a.tlink, .dk-row", { timeout: 15000 }).catch(() => {});
  await shoot(gd, "desk-guest-list");
  await gd.goto(`${BASE}/g/lapboard`);
  await gd.waitForSelector("main >> text=gesture suite", { timeout: 15000 });
  await shoot(gd, "desk-guest-thread");
}

await browser.close();
if (errors.length) console.log("page errors:\n" + [...new Set(errors)].join("\n"));
