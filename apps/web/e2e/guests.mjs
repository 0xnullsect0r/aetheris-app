// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
// Guests end to end against the mock backend (docs/guests.md; no groups or rooms since 2026-12-24):
//   MOCK_PORT=8797 node scripts/mock-backend.mjs; GUEST_RECHECK_MS=1000 AETHERIS_API_URL=http://localhost:8797 pnpm dev -p 3100
//   BASE=http://localhost:3100 OUT=/tmp node e2e/guests.mjs
// The owner grants a guest two agents. The owner's sidebar marks them "shared with". The guest signs in through the
// invite, sees a flat list of their two agents (no rooms, no tree), opens one, writes, and the agent answers in its
// thread; the other agent's thread is separate; an agent they aren't granted is refused; an old room link lands on the
// agent's thread; suspending the guest closes the stream.
import { chromium, devices } from "@playwright/test";

const BASE = process.env.BASE || "http://localhost:3000";
const OUT = process.env.OUT || "/tmp";
const PW = process.env.PW || "correct horse battery";
let failed = 0;
const check = (ok, what) => {
  console.log(`${ok ? "PASS" : "FAIL"} ${what}`);
  if (!ok) failed++;
};
const local = (url) => url.replace(/^https?:\/\/[^/]+/, BASE);
const run = Date.now().toString(36).slice(-4);

const browser = await chromium.launch();
const owner = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
await owner.goto(`${BASE}/login`);
if (owner.url().includes("/setup")) {
  await owner.fill("#name", "Ari");
  await owner.fill("#password", PW);
  await owner.click("text=Create the owner");
  await owner.waitForTimeout(800);
  if (await owner.isVisible("text=Later")) await owner.click("text=Later");   // the passkey offer
} else {
  await owner.fill("#password", PW);
  await owner.click("form button:has-text('Sign in')");
}
await owner.waitForURL(/\/chat/, { timeout: 60000 });
const api = (url, body) => owner.evaluate(async ([u, b]) => {
  const r = await fetch(u, { method: b === undefined ? "GET" : "POST", headers: { "content-type": "application/json" }, body: b === undefined ? undefined : JSON.stringify(b) });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}, [url, body]);

const name = `Guest A ${run}`;
const a = await api("/api/guests", { action: "create", name, agents: ["lapboard", "aetheris-app"] });
check(!!a.body.invite?.url && a.body.synced === true, "the owner adds a guest with two agents; the snapshot reaches the orchestrator");
check((await api("/api/groups", { action: "create", name: "X" })).status === 410, "there is no groups admin any more (410)");
await owner.reload();
const shared = owner.locator(`.dk-row:has(.dk-row__name:text-is("lapboard")) .dk-row__shared`);
await shared.waitFor({ timeout: 15000 });
check((await shared.textContent())?.includes(name), "owner: the agent's row says who it's shared with");
check(!(await owner.isVisible(".g-tree")) && !(await owner.isVisible("text=/ room$/")), "owner: no group tree, no room rows");
await owner.screenshot({ path: `${OUT}/owner-shared.png` });

const ctx = await browser.newContext({ ...devices["iPhone 15"] });
const ga = await ctx.newPage();
await ga.goto(local(a.body.invite.url));
await ga.click("text=Accept the invite");
await ga.click("text=Use a password instead").catch(() => {});
await ga.fill("#gpw", "a long guest password");
await ga.click("text=Save and continue");
await ga.waitForURL(/\/g$/, { timeout: 30000 });
const names = await ga.locator("nav.rail a.tlink .tlink__name").allTextContents();
check(JSON.stringify(names.sort()) === JSON.stringify(["aetheris-app", "lapboard"]), `the guest sees a flat list of their agents (${names})`);
check(!(await ga.isVisible("text=/ room/")) && !(await ga.isVisible(".g-tree")), "no rooms, no tree");
await ga.screenshot({ path: `${OUT}/guest-list.png` });

await ga.locator('nav.rail a.tlink:has-text("lapboard")').click();
await ga.waitForURL(/\/g\/lapboard$/);
check((await ga.textContent(".bar__title")) === "lapboard", "an agent opens its thread at /g/<agent>");
await ga.fill("textarea[aria-label=Message]", "Hello, can you check the launcher build?");
await ga.keyboard.press("Enter");
await ga.waitForSelector(".convo .msg:has-text('Thanks')", { timeout: 15000 });
check(await ga.isVisible(".convo .msg--user:has-text('check the launcher build')"), "the guest's message shows as theirs");
await ga.screenshot({ path: `${OUT}/guest-chat.png` });
await ga.click("header.bar a.back");
await ga.locator('nav.rail a.tlink:has-text("aetheris-app")').click();
await ga.waitForURL(/\/g\/aetheris-app$/);
await ga.waitForTimeout(1000);
check(!(await ga.isVisible("text=check the launcher build")), "another agent's thread is separate");
const refused = await ga.evaluate(async () => (await fetch("/api/g/agents/infra/messages", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: "x" }) })).status);
check(refused === 404, `an agent they aren't granted is refused (${refused})`);
await ga.goto(`${BASE}/g/old-group/lapboard`);
check(/\/g\/lapboard$/.test(ga.url()), "an old room link goes to the agent's thread");

// suspending closes the open stream
await ga.evaluate(() => {
  window.__closed = false;
  const es = new EventSource("/api/g/stream");
  es.onerror = () => { if (es.readyState !== 1) window.__closed = true; };
});
await api("/api/guests", { action: "suspend", id: a.body.id });
await ga.waitForFunction(() => window.__closed === true, null, { timeout: 8000 }).then(() => check(true, "suspending closes the guest's stream"), () => check(false, "suspending closes the guest's stream"));

await browser.close();
console.log(failed ? `${failed} FAILED` : "ALL PASS");
process.exit(failed ? 1 : 0);
