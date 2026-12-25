// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
// Images and archiving against the mock backend: attach (file picker and paste), send, the reply's
// image, the viewer, archive and restore. BASE=http://localhost:3000 OUT=/tmp/x node e2e/images.mjs
import { mkdirSync } from "node:fs";
import { chromium } from "@playwright/test";

const BASE = process.env.BASE || "http://localhost:3000";
const OUT = process.env.OUT || "/tmp/aetheris-images";
const PW = "correct horse battery";
mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch();
// 1024 wide: the two-pane tablet layout (ChatApp: .tlink rows, .composer, .bar__actions); the desktop workspace (>= 1100) is e2e/desktop.mjs.
const ctx = await browser.newContext({ viewport: { width: 1024, height: 900 } });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
const check = (ok, what) => {
  if (!ok) {
    console.error("FAIL:", what);
    process.exitCode = 1;
  } else console.log("ok:", what);
};

await page.goto(`${BASE}/setup`);
if (page.url().includes("/setup")) {
  await page.fill("#name", "Ari");
  await page.fill("#password", PW);
  await page.click("text=Create the owner");
  await page.waitForTimeout(800);
  if (await page.isVisible("text=Later")) await page.click("text=Later");
} else {
  await page.goto(`${BASE}/login`);
  await page.fill("#password", PW);
  await page.click("form button:has-text('Sign in')");
}
await page.waitForURL(/\/chat/);
await page.waitForSelector(".tlink");

// Archived projects are out of the main list, under Archived.
const mainNames = await page.$$eval(".rail__list > div .tlink__name", (els) => els.map((e) => e.textContent));
check(!mainNames.includes("multiforge"), "archived project hidden from the main list");
check(await page.isVisible(".rail__archived summary:has-text('Archived (1)')"), "Archived (1) section shown");

// Attach a file, send it with text.
await page.setInputFiles("input[type=file]", "public/icon-512.png");
await page.waitForSelector(".composer__file[data-state=done]", { timeout: 10000 });
await page.screenshot({ path: `${OUT}/1-composer-attached.png` });
await page.fill("textarea", "Here's the error screenshot");
await page.keyboard.press("Enter");
await page.waitForSelector(".msg--user .imgs__item img");
await page.waitForTimeout(500);
check(await page.$eval(".msg--user .imgs__item img", (i) => i.complete && i.naturalWidth > 0), "sent image renders in my message");
await page.waitForSelector(".turn .imgs__item img", { timeout: 25000 });
await page.waitForTimeout(800);
check(await page.$eval(".turn .imgs__item img", (i) => i.complete && i.naturalWidth > 0), "the reply's image renders inline");
await page.screenshot({ path: `${OUT}/2-thread-images.png` });
await page.click(".turn .imgs__item");
await page.waitForSelector(".lightbox");
check(await page.isVisible(".lightbox a[download]"), "viewer opens with Save");
await page.screenshot({ path: `${OUT}/3-lightbox.png` });
await page.keyboard.press("Escape");

// Paste an image into the box.
await page.evaluate(async () => {
  const blob = await (await fetch("/icon-192.png")).blob();
  const dt = new DataTransfer();
  dt.items.add(new File([blob], "image.png", { type: "image/png" }));
  document.querySelector("textarea").dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
});
await page.waitForSelector(".composer__file[data-state=done]", { timeout: 10000 });
check((await page.$$(".composer__file")).length === 1, "pasted image attached");
await page.click(".composer__file button");

// Archive a project from its thread, then restore it from Archived.
await page.click(".tlink:has-text('lapboard')");
page.once("dialog", (d) => d.accept());
await page.click(".bar__actions button:has-text('Archive')");
await page.waitForTimeout(1800);
check(await page.isVisible(".rail__archived summary:has-text('Archived (2)')"), "archive moves the project to Archived");
await page.click(".bar__actions button:has-text('Restore')");
await page.waitForTimeout(1800);
check(await page.isVisible(".rail__archived summary:has-text('Archived (1)')"), "restore brings it back");

const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, storageState: await ctx.storageState() });
const p2 = await phone.newPage();
await p2.goto(`${BASE}/chat/main`);
await p2.waitForSelector(".imgs__item img", { timeout: 15000 });
await p2.waitForTimeout(800);
await p2.screenshot({ path: `${OUT}/4-phone-images.png` });
await browser.close();
console.log(errors.length ? `page errors:\n${errors.join("\n")}` : "no page errors");
