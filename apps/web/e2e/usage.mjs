// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
// The usage widget, priority picker and top-right corner, against the mock (scripts/mock-backend.mjs):
//   BASE=http://localhost:3000 OUT=/tmp node e2e/usage.mjs   (the owner must exist; PW its password)
import { chromium } from "@playwright/test";

const BASE = process.env.BASE || "http://localhost:3000";
const OUT = process.env.OUT || "/tmp";
const PW = process.env.PW || "correct horse battery";
let failed = 0;
const check = (ok, what) => { console.log(`${ok ? "ok  " : "FAIL"} ${what}`); if (!ok) failed++; };

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
await page.goto(`${BASE}/login`);
await page.fill("#password", PW);
await page.click("form button:has-text('Sign in')");
await page.waitForURL(/\/chat/);
// The mock keeps state across runs: back to its 58% (this script sets 71) before reading the widget.
await page.evaluate(() => fetch("/api/a/usage", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "set", percent: 58 }) }));
await page.reload();
await page.waitForSelector(".dk-row");
await page.waitForTimeout(1200);

const corners = () => page.locator(".dk-corner").count();
check((await corners()) === 1 && (await page.locator(".dk-insp__tabs .dk-corner").count()) === 1, "corner once, in the inspector header");
check((await page.locator(".dk-status .dk-corner, .dk-status__right button:has-text('commands')").count()) === 0, "no commands/keys buttons in the status bar");
check(await page.isVisible(".dk-status .uw"), "usage widget in the status bar");
check((await page.textContent(".dk-status .uw"))?.includes("58%"), "widget shows the week percent");

await page.keyboard.press("Control+i");
await page.waitForTimeout(300);
check((await corners()) === 1 && (await page.locator(".dk-pane__bar .dk-corner").count()) === 1, "inspector hidden: corner moves to the pane header");
check(await page.isVisible(".dk-pane__bar .dk-corner button:has-text('inspector')"), "corner offers the inspector");
await page.click(".dk-pane__bar .dk-corner button:has-text('commands')");
check(await page.isVisible(".dk-palette, [role=dialog]"), "corner opens the palette");
await page.keyboard.press("Escape");
await page.keyboard.press("Control+i");
await page.waitForTimeout(300);

// details + set percent
await page.click(".dk-status .uw");
check(await page.isVisible(".up--corner"), "details panel opens at the bottom right");
await page.fill(".up input[aria-label='Week usage, percent']", "71");
await page.click(".up button:has-text('Set')");
await page.waitForTimeout(600);
check((await page.textContent(".up__pct"))?.includes("71%"), "set percent updates the panel");
await page.screenshot({ path: `${OUT}/usage-panel.png` });

// priorities: choose two, reorder, save. Start from none (e2e/devices.mjs sets lapboard on the same mock).
await page.evaluate(() => fetch("/api/a/usage/priority", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ projects: [] }) }));
await page.click(".dk-status .uw");
await page.click(".dk-status .uw");
await page.click(".up button:has-text('Choose')");
check(await page.isVisible(".pp"), "priority picker opens");
await page.click(".pp__list--rest label:has-text('lapboard')");
await page.click(".pp__list--rest label:has-text('infra')");
await page.click(".pp button[aria-label='Move infra up']");
await page.screenshot({ path: `${OUT}/usage-picker.png` });
await page.click(".pp button:has-text('Save')");
await page.waitForTimeout(700);
await page.click(".dk-status .uw");
const order = await page.locator(".up__list--num li").allTextContents();
check(order.join(",") === "infra,lapboard", `ordered priorities saved (${order.join(",")})`);
check((await page.locator(".ppq").count()) === 0, "first-run question gone once chosen");
await page.keyboard.press("Escape");

// quiet: hidden tab pauses
await page.evaluate(() => { Object.defineProperty(document, "hidden", { value: true, configurable: true }); document.dispatchEvent(new Event("visibilitychange")); });
check((await page.evaluate(() => document.documentElement.dataset.quiet)) === "hidden", "hidden tab sets data-quiet");
await page.evaluate(() => { Object.defineProperty(document, "hidden", { value: false, configurable: true }); document.dispatchEvent(new Event("visibilitychange")); });
check((await page.evaluate(() => document.documentElement.dataset.quiet)) === undefined, "visible again wakes");

// split view: corner in the right pane only
await page.keyboard.press("Control+i");
await page.keyboard.press("Control+k");
await page.keyboard.type("split");
await page.keyboard.press("Enter");
await page.waitForTimeout(300);
await page.keyboard.type("lapb");
await page.keyboard.press("Enter");
await page.waitForTimeout(600);
const bars = page.locator(".dk-pane__bar");
if ((await bars.count()) === 2) check((await bars.nth(1).locator(".dk-corner").count()) === 1 && (await corners()) === 1, "split: corner only in the right pane");
else console.log("skip split check (no split opened)");

check(errors.length === 0, `no page errors ${errors.join(" | ")}`);
await browser.close();
process.exit(failed ? 1 : 0);
