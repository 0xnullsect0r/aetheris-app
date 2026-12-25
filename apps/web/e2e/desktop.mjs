// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
// Walks the desktop workspace (components/desktop/*) against the mock backend: palette, a live
// "#long" turn, the inspector's tool detail, Esc and double-Esc interrupt, slash commands, prompt
// history, a question chosen with "1" and sent with Enter, receipts, the shortcut sheet, split view, the wide screen,
// and the phone layout still being the phone layout. Saves screenshots; prints PASS/FAIL lines.
//   BASE=http://localhost:3000 OUT=/tmp node e2e/desktop.mjs   (the owner must exist; PW its password)
import { chromium } from "@playwright/test";

const BASE = process.env.BASE || "http://localhost:3000";
const OUT = process.env.OUT || "/tmp";
const PW = process.env.PW || "correct horse battery";
const shot = (p, name) => p.screenshot({ path: `${OUT}/desktop-${name}.png` });
let failed = 0;
const check = (ok, what) => {
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"} ${what}`);
};

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
await ctx.grantPermissions(["clipboard-read", "clipboard-write"], { origin: BASE });
const page = await ctx.newPage();
const errors = [];
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
page.on("pageerror", (e) => errors.push(String(e)));
page.on("dialog", (d) => void d.accept());

await page.goto(`${BASE}/login`);
await page.fill("#password", PW);
// Sign-in is rate limited (8 tries per IP per 5 min, successes too, with backoff): after a run of e2e scripts it
// answers 429 and the wait for /chat used to time out with nothing to go on. Say so; a cold dev server gets 2 min.
const [login] = await Promise.all([page.waitForResponse((r) => r.url().endsWith("/api/auth/login")), page.click("form button:has-text('Sign in')")]);
if (login.status() === 429) throw new Error("sign-in rate limited (429): wait a few minutes or restart the dev server");
await page.waitForURL(/\/chat/, { timeout: 120000 });
await page.waitForSelector(".dk-row");
await page.waitForTimeout(1500);
check(await page.isVisible(".dk-insp"), "desktop workspace with inspector at 1440");
await shot(page, "1440-main");

// Drag handles: widen the sidebar 120 px, keep it across a reload, double-click to reset.
{
  const railW = async () => (await page.locator(".dk-rail").first().boundingBox()).width;
  const before = await railW();
  const h = await page.locator(".dk-split[aria-label='Resize the sidebar']").boundingBox();
  await page.mouse.move(h.x + h.width / 2, h.y + 200);
  await page.mouse.down();
  await page.mouse.move(h.x + h.width / 2 + 60, h.y + 200, { steps: 4 });
  await page.mouse.move(h.x + h.width / 2 + 120, h.y + 200, { steps: 4 });
  await page.mouse.up();
  await page.waitForTimeout(200);
  const after = await railW();
  check(Math.abs(after - before - 120) <= 2, `dragging the sidebar edge widens it (${Math.round(before)} → ${Math.round(after)})`);
  await shot(page, "1440-resized");
  await page.reload();
  await page.waitForSelector(".dk-row");
  check(Math.abs((await railW()) - after) <= 2, "the width survives a reload");
  await page.dblclick(".dk-split[aria-label='Resize the sidebar']");
  await page.waitForTimeout(200);
  check(Math.abs((await railW()) - before) <= 2, "double-click resets the width");
  const ih = page.locator(".dk-split[aria-label='Resize the inspector']");
  const iw0 = Number(await ih.getAttribute("aria-valuenow"));
  await ih.focus();
  await page.keyboard.press("ArrowLeft");
  check(Number(await ih.getAttribute("aria-valuenow")) === iw0 + 16, "← on the inspector handle widens it by 16 px");
  await page.dblclick(".dk-split[aria-label='Resize the inspector']");
  await page.locator(".dk-pane__bar").first().click();
}

// Palette: fuzzy jump.
await page.keyboard.press("Control+k");
await page.keyboard.type("lapb");
await page.waitForTimeout(200);
await shot(page, "1440-palette");
check((await page.textContent(".dk-palette__list li[aria-selected='true']"))?.includes("lapboard"), "palette ranks lapboard first for 'lapb'");
await page.keyboard.press("Enter");
await page.waitForURL(/lapboard/);
await page.waitForTimeout(800);
check((await page.textContent(".dk-pane__bar"))?.includes("waiting"), "lapboard shows the background (waiting) state");
check((await page.textContent(".dk-insp"))?.includes("cargo test"), "inspector lists what lapboard waits on");
await shot(page, "1440-background");

// A live turn in aetheris-app.
await page.keyboard.press("Alt+ArrowDown");
await page.waitForURL(/aetheris-app/);
await page.waitForTimeout(600);
check(true, "Alt+↓ moves to the next thread");
await page.keyboard.press("/");
await page.keyboard.type("#long fix the receipt line on narrow screens");
await page.keyboard.press("Enter");
await page.waitForSelector(".dt-spin");
await page.waitForTimeout(9000);
const spin = await page.textContent(".dt-spin");
check(/…/.test(spin ?? "") && /esc to interrupt/.test(spin ?? ""), `spinner line: ${spin?.trim()}`);
await shot(page, "1440-live");
await page.locator(".dt-tool__head:has-text('Search')").first().click();
await page.waitForTimeout(300);
check((await page.textContent(".dk-detail"))?.includes("pattern"), "clicking a tool line opens its detail in the inspector");
await shot(page, "1440-tool-detail");
await page.locator(".dt-tool__head:has-text('Task')").first().click();
await page.waitForSelector(".dt-nest .dt-tool");
check(await page.isVisible(".dt-nest .dt-tool"), "sub-agent calls render nested");
await page.waitForSelector(".dt-turnfoot >> nth=-1", { timeout: 40000 });
await page.waitForFunction(() => !document.querySelector(".dt-spin"), null, { timeout: 40000 });
await page.waitForTimeout(500);
await page.locator(".dt-tool__head:has-text('Update')").first().click();
await page.waitForTimeout(300);
check(await page.isVisible(".dk-detail .dt-diff"), "Edit shows as a diff in the inspector");
await shot(page, "1440-finished");

// History: ↑ in the empty prompt recalls the last message.
await page.keyboard.press("/");
await page.keyboard.press("ArrowUp");
check((await page.inputValue(".dp textarea")).startsWith("#long"), "↑ recalls the previous message");
await page.fill(".dp textarea", "");

// Esc (prompt empty) interrupts a running turn.
await page.keyboard.type("#long second run");
await page.keyboard.press("Enter");
await page.waitForSelector(".dt-spin");
await page.waitForTimeout(3000);
await page.keyboard.press("Escape");
await page.waitForFunction(() => [...document.querySelectorAll(".dt-turnfoot")].some((e) => e.textContent?.includes("interrupted")), null, { timeout: 10000 });
check(true, "Esc in an empty prompt interrupts the turn");
await shot(page, "1440-interrupted");

// Double Esc with text in the prompt.
await page.keyboard.type("#long third run");
await page.keyboard.press("Enter");
await page.waitForSelector(".dt-spin");
await page.waitForTimeout(2500);
await page.keyboard.type("a draft");
await page.keyboard.press("Escape");
await page.waitForTimeout(100);
check(await page.isVisible("text=Esc again to interrupt"), "first Esc with a draft only warns");
await shot(page, "1440-esc-armed");
await page.keyboard.press("Escape");
await page.waitForFunction(() => [...document.querySelectorAll(".dt-turnfoot")].filter((e) => e.textContent?.includes("interrupted")).length >= 2, null, { timeout: 10000 });
check(true, "double Esc interrupts");
await page.fill(".dp textarea", "");

// Slash commands.
await page.keyboard.type("/pa");
await page.waitForSelector(".dp-menu");
await shot(page, "1440-slash");
await page.keyboard.press("Enter"); // completes to /pause
check((await page.inputValue(".dp textarea")) === "/pause", "Enter completes the slash command");
await page.keyboard.press("Enter"); // runs it
await page.waitForTimeout(1500);
check((await page.textContent(".dk-pane__bar"))?.includes("paused"), "/pause pauses the project");
await page.keyboard.type("/resume");
await page.keyboard.press("Enter");
await page.waitForTimeout(1500);
check(!(await page.textContent(".dk-pane__bar"))?.includes("paused"), "/resume resumes it");

// A question answered with "1" (focus outside the prompt). "#ask" has the mock raise a fresh one: the seeded question
// is answered by the first run and, after a few runs' #long turns, out of the loaded history (it used to time out here).
await page.keyboard.type("#ask");
await page.keyboard.press("Enter");
const openQ = page.locator(".dt-q:not(:has(.dt-q__answer))").last();
await openQ.waitFor({ timeout: 10000 });
const answered = () => page.locator(".dt-q__answer").count();
const answered0 = await answered();
await page.click(".dk-pane__bar");
await openQ.scrollIntoViewIfNeeded();
await page.keyboard.press("1");
await page.waitForSelector(".dt-q__opt[data-chosen]", { timeout: 3000 });
check((await answered()) === answered0, "key 1 only selects the first option");
await shot(page, "1440-question-chosen");
await page.keyboard.press("Escape");
await page.waitForTimeout(200);
check(!(await page.isVisible(".dt-q__opt[data-chosen]")), "Esc clears the selection");
await page.keyboard.press("1");
await page.keyboard.press("Enter");
await page.waitForFunction((n) => document.querySelectorAll(".dt-q__answer").length > n, answered0, { timeout: 5000 });
check(true, "1 then Enter answers with the first option");

// Repeated host events fold into one line; the palette searches message text and jumps to the hit.
await page.keyboard.press("Control+k");
await page.keyboard.type("Aetheris");
await page.keyboard.press("Enter");
await page.waitForTimeout(800);
const folded = await page.locator(".dt-sys > summary", { hasText: "AriPC is back" }).allTextContents();
check(folded.length === 1 && folded[0].includes("×3"), `repeated worker events fold into one ×3 line (${folded.length})`);
await page.keyboard.press("Control+k");
await page.keyboard.type("re-synced the brand");
await page.waitForSelector(".dk-palette__group:has-text('Messages')", { timeout: 3000 });
await shot(page, "1440-palette-messages");
const hitLabel = await page.locator(".dk-palette li:has(.dk-palette__group:has-text('Messages')) .dk-palette__label").first().textContent();
check(/re-synced the brand/i.test(hitLabel ?? ""), "palette finds a message by its text");
await page.locator(".dk-palette li:has(.dk-palette__group:has-text('Messages')) button").first().click();
await page.waitForSelector(".dt-it[data-flash]", { timeout: 3000 });
check(true, "picking a message hit jumps to it and flashes it");

// A finished turn whose tool result never came says "no result", not "running…" forever.
await page.click(".dk-pane__bar");
await page.keyboard.press("/");
await page.keyboard.type("Status? #lost");
await page.keyboard.press("Enter");
await page.waitForSelector(".dt-tool[data-state='lost']", { timeout: 8000 });
check((await page.locator(".dt-tool[data-state='lost'] .dt-tool__run").first().textContent()) === "no result", "a lost tool result reads 'no result' once the turn ended");
await page.click(".dk-pane__bar");

// Older history: a message beyond the loaded page is found by the server search and jumped to.
await page.keyboard.press("Control+k");
await page.keyboard.type("kernel rollout plan");
let searches = 0;
const countSearch = (r) => { if (r.url().includes("/api/a/search")) searches++; };
page.on("request", countSearch);
await page.waitForSelector(".dk-palette__group:has-text('Older messages')", { timeout: 5000 });
await page.waitForTimeout(1500);
page.off("request", countSearch);
check(searches >= 1 && searches <= 3, `the server search runs once per query, not on every render (${searches})`);
check(!(await page.textContent(".dk-palette__foot"))?.includes("searching"), "the footer stops saying 'searching' once results are in");
await shot(page, "1440-palette-older");
await page.locator(".dk-palette li:has(.dk-palette__group:has-text('Older messages')) button").first().click();
await page.waitForSelector(".dt-it[data-flash]", { timeout: 15000 });
check((await page.locator(".dt-it[data-flash]").textContent())?.includes("Kernel rollout plan"), "an older hit loads that history, scrolls to the message and flashes it");
await page.click(".dk-pane__bar");

// Shortcut sheet; rail and inspector toggles.
await page.keyboard.press("?");
await page.waitForSelector(".dk-sheet");
await shot(page, "1440-shortcuts");
await page.keyboard.press("Escape");
await page.keyboard.press("Control+b");
await page.keyboard.press("o");
await page.waitForTimeout(300);
check(await page.isVisible(".dk-rail--compact"), "Ctrl+B collapses the rail");
await shot(page, "1440-compact-rail-tools-collapsed");
await page.keyboard.press("Control+b");
await page.keyboard.press("o");

// Receipts in main.
await page.goto(`${BASE}/chat/main`);
await page.waitForSelector(".dp textarea");
await page.click(".dp textarea");
await page.keyboard.type("Status? #silent");
await page.keyboard.press("Enter");
await page.waitForSelector(".receipt:has-text('Sent')", { timeout: 5000 });
check(true, "receipt shows Sent");
await shot(page, "1440-receipt");

// Split view from the palette.
await page.keyboard.press("Control+k");
await page.keyboard.type("split");
await page.keyboard.press("Enter");
await page.waitForTimeout(200);
await page.keyboard.type("infra");
await page.keyboard.press("Enter");
await page.waitForTimeout(1500);
check((await page.locator(".dk-pane").count()) === 2, "split view shows two panes");
await shot(page, "1440-split");

// Wide screen.
const wide = await browser.newContext({ viewport: { width: 2560, height: 1440 }, storageState: await ctx.storageState() });
const w = await wide.newPage();
await w.goto(`${BASE}/chat/project%3Aaetheris-app`);
await w.waitForSelector(".dt-tool");
await w.waitForSelector(".dk-status__conn[data-ok=\"true\"]", { timeout: 15000 });
await w.waitForTimeout(1500);
await shot(w, "2560");

// Phone: unchanged layout.
const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, storageState: await ctx.storageState() });
const p = await phone.newPage();
await p.goto(`${BASE}/chat`);
await p.waitForSelector(".tlink");
await p.waitForTimeout(800);
check((await p.locator(".dk").count()) === 0, "phone keeps the phone layout");
await shot(p, "390-list");
await p.click(".tlink:has-text('aetheris-app')");
await p.waitForTimeout(1500);
await shot(p, "390-thread");

await browser.close();
console.log(errors.length ? `console errors:\n${errors.join("\n")}` : "no console errors");
console.log(failed ? `${failed} FAILED` : "all passed");
process.exit(failed ? 1 : 0);
