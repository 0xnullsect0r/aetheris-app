// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
// The owner's controls over Aetheris end to end against the mock backend (docs/protocol.md, "Owner controls"):
//   MOCK_PORT=8797 MOCK_PENDING=2 node scripts/mock-backend.mjs; pnpm dev -p 3100
//   BASE=http://localhost:3100 OUT=/tmp node e2e/controls.mjs
// Desktop: "2 messages waiting · Read now" in the main conversation, Stop Aetheris (confirm, with a reason) → the
// hold banner → Resume; Stop all agents lists the agents it will end (the 409's would_stop), then stops them; a
// running agent has Stop in its header and on its sidebar row. Phone: the same controls in the list and the main
// thread. Screenshots in OUT.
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
await page.waitForSelector(".ctl-bar", { timeout: 15000 });
check(await page.isVisible(".dk .ctl-bar button:has-text('Stop Aetheris')"), "desktop: Stop Aetheris in the sidebar");
await page.waitForSelector(".ctl-inbox:has-text('2 messages waiting')", { timeout: 15000 });
check(true, "desktop: 2 messages waiting in the main conversation");
await page.screenshot({ path: `${OUT}/controls-desktop.png` });

await page.click(".ctl-inbox button:has-text('Read now')");
await page.waitForSelector(".ctl-inbox:has-text('reading 2 waiting messages now')", { timeout: 8000 }).catch(() => null);
check(await page.isVisible(".ctl-inbox__ack"), "desktop: Read now is acknowledged");
check(!(await page.isVisible(".ctl-inbox:has-text('waiting · ')")) && !(await page.isVisible(".ctl-inbox__text")), "desktop: nothing waits after Read now");

await page.click(".ctl-bar button:has-text('Stop Aetheris')");
await page.waitForSelector(".ctl-dialog");
await page.fill(".ctl-dialog input", "testing the hold");
await page.screenshot({ path: `${OUT}/controls-confirm-hold.png` });
await page.click(".ctl-dialog button:has-text('Stop Aetheris')");
await page.waitForSelector(".ctl-hold:has-text('Aetheris is on hold — testing the hold')", { timeout: 8000 });
check(true, "desktop: the hold banner shows the reason");
check(await page.isVisible(".dk-status__hold"), "desktop: the status bar says on hold");
await page.screenshot({ path: `${OUT}/controls-on-hold.png` });
await page.locator(".ctl-hold button:has-text('Resume')").first().click();
await page.waitForSelector(".ctl-hold", { state: "detached", timeout: 8000 });
check(true, "desktop: Resume ends the hold");

await page.click(".ctl-bar button:has-text('Stop all agents')");
await page.waitForSelector(".ctl-dialog");
const listed = await page.locator(".ctl-dialog__list li").count();
check(listed > 0, `desktop: Stop all agents lists the agents it will end (${listed})`);
await page.screenshot({ path: `${OUT}/controls-confirm-stop-all.png` });
await page.click(".ctl-dialog button:has-text('Cancel')");

// a running agent: Stop on its row and in its header
const rowStop = page.locator(".dk-rail .row-stop").first();
check(await rowStop.isVisible(), "desktop: a running agent has Stop on its sidebar row");
await page.locator(".dk-rail .row-ctl a").first().click();
await page.waitForSelector(".dk-pane__bar button:has-text('Stop')");
check(true, "desktop: the agent's header has Stop");
await page.screenshot({ path: `${OUT}/controls-agent.png` });

await page.click(".ctl-bar button:has-text('Stop all agents')");
await page.waitForSelector(".ctl-dialog");
await page.click(".ctl-dialog button:has-text('Stop them')");
await page.waitForSelector(".ctl-bar__note", { timeout: 8000 });
check(/Stopped/.test(await page.locator(".ctl-bar__note").innerText()), "desktop: Stop all agents stops them");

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
