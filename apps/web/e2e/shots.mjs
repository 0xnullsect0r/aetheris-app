// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
// Walks a fresh instance (with the mock backend) through setup, chat, a sent message, the
// expanded activity of a turn, a question, settings and the phone layout; saves screenshots.
//   BASE=http://localhost:3000 OUT=/tmp/shots node e2e/shots.mjs
import { mkdirSync } from "node:fs";
import { chromium } from "@playwright/test";

const BASE = process.env.BASE || "http://localhost:3000";
const OUT = process.env.OUT || "/tmp/aetheris-shots";
const PW = process.env.PW || "correct horse battery";
mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch();
// 1024 wide: the two-pane tablet layout (ChatApp, .tlink rows); the desktop workspace (>= 1100) has e2e/desktop.mjs.
const ctx = await browser.newContext({ viewport: { width: 1024, height: 900 } });
const page = await ctx.newPage();
const errors = [];
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
page.on("pageerror", (e) => errors.push(String(e)));

await page.goto(`${BASE}/setup`);
if (page.url().includes("/setup")) {
  await page.screenshot({ path: `${OUT}/01-setup.png` });
  await page.fill("#name", "Ari");
  await page.fill("#password", PW);
  await page.click("text=Create the owner");
  // The passkey step (where the browser offers one) or straight to /chat; a cold dev server takes seconds either way.
  await page.waitForFunction(() => location.pathname.startsWith("/chat") || [...document.querySelectorAll("a")].some((a) => a.textContent === "Later"), null, { timeout: 30000 });
  if (await page.isVisible("text=Later")) await page.click("text=Later");
} else {
  await page.goto(`${BASE}/login`);
  await page.fill("#password", PW);
  await page.click("form button:has-text('Sign in')");
}
await page.waitForURL(/\/chat/);
await page.waitForSelector(".tlink");
await page.waitForTimeout(1500);
await page.screenshot({ path: `${OUT}/02-chat-main.png` });

await page.fill("textarea", "How is the lapboard build going?");
await page.keyboard.press("Enter");
await page.waitForTimeout(1600);
await page.screenshot({ path: `${OUT}/03-turn-running.png` });
await page.locator(".activity__row").last().click();
await page.waitForTimeout(900);
await page.screenshot({ path: `${OUT}/04-thinking-live.png` });
await page.waitForSelector(".activity__row:has-text('Thought for')", { timeout: 20000 });
await page.waitForTimeout(500);
await page.locator(".activity__row:has-text('Thought for')").last().click();
await page.locator(".step__head:has-text('Bash')").last().click();
await page.waitForTimeout(300);
await page.screenshot({ path: `${OUT}/05-activity-expanded.png`, fullPage: false });

await page.click(".tlink:has-text('aetheris-app')");
await page.waitForSelector(".question");
await page.waitForTimeout(600);
await page.screenshot({ path: `${OUT}/06-project-question.png` });

await page.goto(`${BASE}/settings`);
await page.click("text=Pair a phone");
await page.waitForSelector(".paircode");
await page.screenshot({ path: `${OUT}/07-settings.png`, fullPage: true });

const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, storageState: await ctx.storageState() });
const p2 = await phone.newPage();
await p2.goto(`${BASE}/chat`);
await p2.waitForSelector(".tlink");
await p2.waitForTimeout(800);
await p2.screenshot({ path: `${OUT}/08-phone-list.png` });
await p2.click(".tlink:has-text('Aetheris')");
await p2.waitForTimeout(1500);
await p2.screenshot({ path: `${OUT}/09-phone-thread.png` });

await browser.close();
console.log(errors.length ? `console errors:\n${errors.join("\n")}` : "no console errors");
