// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
// The owner's controls over Aetheris end to end against the mock backend (docs/protocol.md, "Owner controls"):
//   MOCK_PORT=8797 MOCK_PENDING=2 node scripts/mock-backend.mjs; pnpm dev -p 3100
//   BASE=http://localhost:3100 OUT=/tmp node e2e/controls.mjs
// With the control service stand-in (Stop goes there first; the brain's own route is the fallback):
//   MOCK_PORT=8797 MOCK_CONTROL_PORT=8798 MOCK_WEDGED=1 MOCK_PENDING=2 node scripts/mock-backend.mjs
//   AETHERIS_API_URL=http://localhost:8797 AETHERIS_CONTROL_URL=http://localhost:8798 pnpm dev -p 3100
//   BASE=http://localhost:3100 WEDGED=1 node e2e/controls.mjs   (Stop shows the forced result's honest text)
// Desktop: "2 messages waiting · Read now" in the main conversation; the inspector's Thread tab (main) has Stop
// Aetheris (at once, a short result) → Resume, and Stop all agents (asks first, listing the running agents); a running
// agent has Stop agent in its Thread tab and Stop in its header; the sidebar has no stop buttons. Phone: Stop Aetheris
// and Stop all agents in the list and the main thread. Screenshots in OUT.
import { chromium, devices } from "@playwright/test";

const BASE = process.env.BASE || "http://localhost:3000";
const OUT = process.env.OUT || "/tmp";
const PW = process.env.PW || "correct horse battery";
let failed = 0;
const check = (ok, what) => {
  console.log(`${ok ? "PASS" : "FAIL"} ${what}`);
  if (!ok) failed++;
};

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));

await page.goto(`${BASE}/login`);
if (page.url().includes("/setup")) {
  await page.fill("#name", "Ari");
  await page.fill("#password", PW);
  await page.click("text=Create the owner");
  await page.waitForTimeout(800);
  if (await page.isVisible("text=Later")) await page.click("text=Later");
} else {
  await page.fill("#password", PW);
  await page.click("form button:has-text('Sign in')");
}
await page.waitForURL(/\/chat/);
await page.goto(`${BASE}/chat`);
await page.goto(`${BASE}/chat/main`);
await page.waitForSelector(".dk-insp .ctl-panel", { timeout: 15000 });
check(await page.isVisible(".dk-insp .ctl-panel button:has-text('Stop Aetheris')"), "desktop: Stop Aetheris in the inspector's Thread tab");
check(await page.isVisible(".dk-insp .ctl-panel button:has-text('Stop all agents')"), "desktop: Stop all agents in the inspector's Thread tab");
check(!(await page.isVisible(".dk-rail .ctl-bar")) && !(await page.isVisible(".dk-rail .row-stop")), "desktop: no stop buttons in the sidebar");
await page.waitForSelector(".ctl-inbox:has-text('2 messages waiting')", { timeout: 15000 });
check(true, "desktop: 2 messages waiting in the main conversation");
await page.screenshot({ path: `${OUT}/controls-desktop.png` });

await page.click(".ctl-inbox button:has-text('Read now')");
await page.waitForSelector(".ctl-inbox:has-text('reading 2 waiting messages now')", { timeout: 8000 }).catch(() => null);
check(await page.isVisible(".ctl-inbox__ack"), "desktop: Read now is acknowledged");
check(!(await page.isVisible(".ctl-inbox:has-text('waiting · ')")) && !(await page.isVisible(".ctl-inbox__text")), "desktop: nothing waits after Read now");

// Stop Aetheris: at once (a hard kill of the turn), a short result, then Resume while the hold is on
await page.click(".ctl-panel button:has-text('Stop Aetheris')");
await page.waitForSelector(".ctl-panel__note", { timeout: 8000 });
const stopNote = await page.locator(".ctl-panel__note").innerText();
check(/Stopped|Nothing was running|restarted hard|Killed/.test(stopNote), `desktop: Stop Aetheris says what it did (${stopNote.slice(0, 80)})`);
if (process.env.WEDGED === "1") check(/didn't answer/.test(stopNote) && /restarted hard/.test(stopNote), "desktop: a wedged brain's forced stop is reported honestly");
await page.waitForSelector(".ctl-hold", { timeout: 8000 });
check(await page.isVisible(".dk-status__hold"), "desktop: the status bar says on hold");
await page.screenshot({ path: `${OUT}/controls-on-hold.png` });
await page.click(".ctl-panel button:has-text('Resume')");
await page.waitForSelector(".ctl-hold", { state: "detached", timeout: 8000 });
check(true, "desktop: Resume ends the hold");

await page.click(".ctl-panel button:has-text('Stop all agents')");
await page.waitForSelector(".ctl-dialog");
const listed = await page.locator(".ctl-dialog__list li").count();
check(listed > 0, `desktop: Stop all agents lists the agents it will end (${listed})`);
await page.screenshot({ path: `${OUT}/controls-confirm-stop-all.png` });
await page.click(".ctl-dialog button:has-text('Cancel')");

// a running agent: Stop agent in the inspector and Stop in its header
const running = page.locator(".dk-rail .dk-row:has(.dk-dot[data-state='running']), .dk-rail .dk-row:has(.dk-dot[data-state='background'])").first();
await running.click();
await page.waitForSelector(".dk-insp .ctl-panel button:has-text('Stop agent'):not([disabled])", { timeout: 8000 });
check(true, "desktop: a running agent has Stop agent in the inspector");
check(await page.isVisible(".dk-pane__bar button:has-text('Stop')"), "desktop: the agent's header has Stop");
await page.screenshot({ path: `${OUT}/controls-agent.png` });

await page.goto(`${BASE}/chat/main`);
await page.waitForSelector(".dk-insp .ctl-panel", { timeout: 15000 });
await page.click(".ctl-panel button:has-text('Stop all agents')");
await page.waitForSelector(".ctl-dialog");
await page.click(".ctl-dialog button:has-text('Stop them')");
await page.waitForSelector(".ctl-panel__note", { timeout: 8000 });
check(/Stopped/.test(await page.locator(".ctl-panel__note").innerText()), "desktop: Stop all agents stops them");

// the phone layout
const phone = await browser.newContext({ ...devices["Pixel 7"], storageState: await ctx.storageState() });
const p = await phone.newPage();
p.on("pageerror", (e) => errors.push(String(e)));
await p.goto(`${BASE}/chat`);
await p.waitForSelector(".rail .ctl-bar", { timeout: 15000 });
check(await p.isVisible(".rail button:has-text('Stop Aetheris')"), "phone: Stop Aetheris in the list");
check(await p.isVisible(".rail button:has-text('Stop all agents')"), "phone: Stop all agents in the list");
await p.screenshot({ path: `${OUT}/controls-phone-list.png` });
await p.goto(`${BASE}/chat/main`);
await p.waitForSelector(".bar .ctl-bar button", { timeout: 15000 });
check(true, "phone: Stop in the main thread's header");
await p.screenshot({ path: `${OUT}/controls-phone-main.png` });

check(!errors.length, `no page errors${errors.length ? `: ${errors.join(" | ")}` : ""}`);
await browser.close();
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
