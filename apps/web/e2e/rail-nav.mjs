// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
// The desktop sidebar keeps its place: with the rail list scrolled down, clicking a thread lower in it (a group room,
// an agent in the last group) opens /chat/<id> without the list jumping back to the top, the selected row stays in
// view, a poll doesn't reset it either, and a reload brings the list back to where it was.
//   MOCK_PORT=8797 node scripts/mock-backend.mjs; pnpm dev -p 3100
//   BASE=http://localhost:3100 OUT=/tmp node e2e/rail-nav.mjs   (makes the owner if there's none; PW its password)
import { chromium } from "@playwright/test";

const BASE = process.env.BASE || "http://localhost:3000";
const OUT = process.env.OUT || "/tmp";
const PW = process.env.PW || "correct horse battery";
let failed = 0;
const check = (ok, what) => {
  console.log(`${ok ? "PASS" : "FAIL"} ${what}`);
  if (!ok) failed++;
};
const run = Date.now().toString(36).slice(-4);

const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 1440, height: 700 } })).newPage();
page.setDefaultTimeout(120000);
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
await page.goto(`${BASE}/login`);
if (page.url().includes("/setup")) {
  await page.fill("#name", "Ari");
  await page.fill("#password", PW);
  await page.click("text=Create the owner");
  await page.waitForTimeout(800);
  if (await page.isVisible("text=Later")) await page.click("text=Later");   // the passkey offer
} else {
  await page.fill("#password", PW);
  await page.click("form button:has-text('Sign in')");
}
await page.waitForURL(/\/chat/, { timeout: 240000 });
const api = (url, body) => page.evaluate(async ([u, b]) => (await fetch(u, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) })).status, [url, body]);

// enough groups that the list scrolls at 700 px; the last one holds an agent (taken out of earlier runs' groups first,
// since an agent shows under one group only)
const earlier = await page.evaluate(async () => ((await (await fetch("/api/groups")).json()).groups ?? []).map((g) => g.id));
for (const gid of earlier.filter((g) => g.startsWith("rail-"))) await api("/api/groups", { action: "agents", gid, projects: [] });
for (let i = 0; i < 14; i++) await api("/api/groups", { action: "create", name: `Rail ${run} ${String(i).padStart(2, "0")}`, id: `rail-${run}-${i}` });
await api("/api/groups", { action: "agents", gid: `rail-${run}-13`, projects: ["infra"] });
await page.goto(`${BASE}/chat`);
await page.waitForSelector(".dk-rail__list .dk-row");
await page.waitForTimeout(1500);

const list = page.locator(".dk-rail__list");
const scrollTop = () => list.evaluate((el) => el.scrollTop);
const inView = (sel) => page.evaluate((s) => {
  const el = document.querySelector(s);
  const box = document.querySelector(".dk-rail__list")?.getBoundingClientRect();
  if (!el || !box) return false;
  const r = el.getBoundingClientRect();
  return r.top >= box.top - 1 && r.bottom <= box.bottom + 1;
}, sel);
const overflow = await list.evaluate((el) => el.scrollHeight - el.clientHeight);
check(overflow > 200, `the rail list overflows at 1440x700 (${overflow} px)`);

// 1. a group room lower down
await list.evaluate((el) => { el.scrollTop = el.scrollHeight; });
await page.waitForTimeout(200);
const before = await scrollTop();
const room = page.locator(`.dk-rail details.g-tree[data-group="rail-${run}-11"] .dk-row`).first();
await room.click();
await page.waitForURL(new RegExp(`/chat/group(%3A|:)rail-${run}-11`));
await page.waitForTimeout(800);
const afterRoom = await scrollTop();
check(Math.abs(afterRoom - before) <= 2, `clicking a room keeps the rail's scroll (${before} → ${afterRoom})`);
check(await inView(".dk-rail__list .dk-row[aria-current='page']"), "the selected room row is in view");
await page.screenshot({ path: `${OUT}/rail-nav-room.png` });

// 2. the agent in the last group
const agent = page.locator(`.dk-rail details.g-tree[data-group="rail-${run}-13"] .g-tree__agent[data-agent="infra"] .dk-row`);
await agent.scrollIntoViewIfNeeded();
const before2 = await scrollTop();
await agent.click();
await page.waitForURL(/\/chat\/project(%3A|:)infra/);
await page.waitForTimeout(800);
const afterAgent = await scrollTop();
check(Math.abs(afterAgent - before2) <= 2, `clicking an agent keeps the rail's scroll (${before2} → ${afterAgent})`);
check(await inView(".dk-rail__list .dk-row[aria-current='page']"), "the selected agent row is in view");

// 3. polls (thread list refreshes) don't reset it
await page.waitForTimeout(6000);
check(Math.abs((await scrollTop()) - afterAgent) <= 2, `the scroll survives a few seconds of polling (${await scrollTop()})`);

// 4. the palette jumping to a thread far down brings its row into view
await list.evaluate((el) => { el.scrollTop = 0; });
await page.keyboard.press("Control+k");
await page.keyboard.type(`rail ${run} 12`);
await page.waitForTimeout(300);
await page.keyboard.press("Enter");
await page.waitForURL(new RegExp(`/chat/group(%3A|:)rail-${run}-12`));
await page.waitForTimeout(800);
check(await inView(".dk-rail__list .dk-row[aria-current='page']"), `a palette jump scrolls the selected row into view (${await scrollTop()})`);

// 5. a reload keeps the place
const before5 = await scrollTop();
await page.reload();
await page.waitForSelector(".dk-rail__list .dk-row[aria-current='page']");
await page.waitForTimeout(1500);
check(await inView(".dk-rail__list .dk-row[aria-current='page']"), `after a reload the selected row is in view (${before5} → ${await scrollTop()})`);
await page.screenshot({ path: `${OUT}/rail-nav-reload.png` });

check(!errors.length, `no page errors${errors.length ? `: ${errors.slice(0, 3).join(" | ")}` : ""}`);
await browser.close();
console.log(failed ? `${failed} FAILED` : "ALL PASS");
process.exit(failed ? 1 : 0);
