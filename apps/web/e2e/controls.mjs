// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
// The owner's controls over Aetheris end to end against the mock backend (docs/protocol.md, "Owner controls"):
//   MOCK_PORT=8797 MOCK_PENDING=2 node scripts/mock-backend.mjs; pnpm dev -p 3100
//   BASE=http://localhost:3100 OUT=/tmp node e2e/controls.mjs
// With the control service stand-in (scripts/mock-control.mjs; Stop goes there first, the brain's own route is the
// fallback), MOCK pointing at the mock backend so the test can switch the service's mode (up, wedged, error, down):
//   MOCK_PORT=8797 MOCK_CONTROL_PORT=8798 MOCK_PENDING=2 node scripts/mock-backend.mjs
//   AETHERIS_API_URL=http://localhost:8797 AETHERIS_CONTROL_URL=http://localhost:8798 pnpm dev -p 3100
//   BASE=http://localhost:3100 MOCK=http://localhost:8797 OUT=/tmp/shots node e2e/controls.mjs
// Then: Stop Aetheris through the control service shows its text as is, Resume, Stop all agents asks first listing
// who it ends; a wedged brain's forced stop is reported honestly; with the control service DOWN the same actions go
// to the brain and still work; the control service's errors (ok: false, a 503 resume, a process left) show as
// errors with its own words. Every result text is checked for overflow, desktop (1440x900) and phone (390x844).
// Desktop: "2 messages waiting · Read now" in the main conversation; the inspector's Thread tab (main) has the
// controls; a running agent has Stop agent in its Thread tab and Stop in its header; the sidebar has no stop buttons.
// Phone: Stop Aetheris and Stop all agents in the list, Stop Aetheris in the main thread's header. Screenshots in OUT.
import { mkdirSync } from "node:fs";
import { chromium } from "@playwright/test";

const BASE = process.env.BASE || "http://localhost:3000";
const OUT = process.env.OUT || "/tmp";
const PW = process.env.PW || "correct horse battery";
const MOCK = process.env.MOCK || "";
const TOKEN = process.env.TOKEN || "dev-token";
mkdirSync(OUT, { recursive: true });
let failed = 0;
const check = (ok, what) => {
  console.log(`${ok ? "PASS" : "FAIL"} ${what}`);
  if (!ok) failed++;
};

/** The mock backend's switch for the control service stand-in (scripts/mock-control.mjs). */
async function mock(b) {
  const r = await fetch(`${MOCK}/__mock/control-service`, { method: b ? "POST" : "GET", headers: { authorization: `Bearer ${TOKEN}` }, body: b ? JSON.stringify(b) : undefined });
  if (!r.ok) throw new Error(`mock admin: ${r.status} ${await r.text()}`);
  return r.json();
}

/** Clicks and returns the control POST's answer: which side served it (x-aetheris-control), its status and body. */
async function act(pg, path, click) {
  const [res] = await Promise.all([
    pg.waitForResponse((r) => r.url().endsWith(`/api/a/${path}`) && r.request().method() === "POST", { timeout: 20000 }),
    click(),
  ]);
  return { via: res.headers()["x-aetheris-control"] ?? "", status: res.status(), data: await res.json().catch(() => ({})) };
}

/** Waits until `sel` shows exactly `text` (the result is shown as is). */
const shows = (pg, sel, text) =>
  pg.waitForFunction(([s, t]) => document.querySelector(s)?.textContent?.trim() === t, [sel, String(text).trim()], { timeout: 6000 }).then(() => true, () => false);

/** The element fits: no horizontal scroll inside it, inside the viewport, and the page doesn't scroll sideways. */
async function fits(pg, sel, what) {
  const m = await pg.locator(sel).first().evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { sw: el.scrollWidth, cw: el.clientWidth, sh: el.scrollHeight, ch: el.clientHeight, left: Math.round(r.left), right: Math.round(r.right), bottom: Math.round(r.bottom), vw: innerWidth, vh: innerHeight, docw: document.documentElement.scrollWidth };
  }).catch(() => null);
  check(!!m && m.sw <= m.cw + 1 && m.sh <= m.ch + 1 && m.left >= 0 && m.right <= m.vw + 1 && m.bottom <= m.vh + 1 && m.docw <= m.vw + 1, `${what}: the text fits (${JSON.stringify(m)})`);
}
const tone = (pg, sel) => pg.locator(sel).first().getAttribute("data-tone").catch(() => null);

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
if (MOCK) await mock({ mode: "up", reset_workers: true, resume: true });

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
const inbox = await page.waitForSelector(".ctl-inbox:has-text('messages waiting')", { timeout: 15000 }).catch(() => null);
if (inbox) {
  check(true, "desktop: messages waiting in the main conversation");
  await page.screenshot({ path: `${OUT}/controls-desktop.png` });
  await page.click(".ctl-inbox button:has-text('Read now')");
  await page.waitForSelector(".ctl-inbox:has-text('waiting messages now')", { timeout: 8000 }).catch(() => null);
  check(await page.isVisible(".ctl-inbox__ack"), "desktop: Read now is acknowledged");
  check(!(await page.isVisible(".ctl-inbox:has-text('waiting · ')")) && !(await page.isVisible(".ctl-inbox__text")), "desktop: nothing waits after Read now");
} else console.log("(skip) no messages waiting: start the mock with MOCK_PENDING=2 for the inbox checks");

const NOTE = ".dk-insp .ctl-panel__note";
const PANEL = ".dk-insp .ctl-panel";

// Stop Aetheris: at once (a hard kill of the turn), the control service's text as is, then Resume while the hold is on
let r = await act(page, "control/hold", () => page.click(`${PANEL} button:has-text('Stop Aetheris')`));
if (MOCK) {
  check(r.via === "service" && r.data.path === "brain", `desktop: Stop Aetheris goes to the control service (${r.via}, path ${r.data.path})`);
  check(await shows(page, NOTE, r.data.text), `desktop: its text is shown as is (${r.data.text})`);
} else {
  await page.waitForSelector(NOTE, { timeout: 8000 });
  check(/Stopped|Nothing was running|restarted hard|Killed/.test(await page.locator(NOTE).innerText()), "desktop: Stop Aetheris says what it did");
}
await fits(page, NOTE, "desktop: Stop Aetheris result");
await page.waitForSelector(".ctl-hold", { timeout: 8000 });
check(await page.isVisible(".dk-status__hold"), "desktop: the status bar says on hold");
await page.screenshot({ path: `${OUT}/controls-on-hold.png` });
r = await act(page, "control/hold", () => page.click(`${PANEL} button:has-text('Resume')`));
await page.waitForSelector(".ctl-hold", { state: "detached", timeout: 8000 });
check(!MOCK || r.via === "service", `desktop: Resume ends the hold${MOCK ? ` (through the ${r.via})` : ""}`);
if (MOCK) check(await shows(page, NOTE, r.data.text), `desktop: Resume says ${r.data.text}`);

// Stop all agents asks first, listing who it ends
await page.click(`${PANEL} button:has-text('Stop all agents')`);
await page.waitForSelector(".ctl-dialog");
const items = await page.locator(".ctl-dialog__list li").allInnerTexts();
check(items.length > 0, `desktop: Stop all agents lists the agents it will end (${items.join("; ")})`);
if (MOCK) {
  const lead = await page.locator(".ctl-dialog .pp__lead p").first().innerText();
  check(["lapboard", "aetheris-app", "infra"].every((n) => items.some((i) => i.startsWith(n)) && lead.includes(n)) && !items.some((i) => i.startsWith("route-planner")),
    `desktop: the confirmation names the running agents only (${lead})`);
  check(/^Stop 3 agents\?$/.test(await page.locator(".ctl-dialog .pp__title").innerText()), "desktop: the confirmation says how many");
}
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
await page.waitForSelector(PANEL, { timeout: 15000 });
await page.click(`${PANEL} button:has-text('Stop all agents')`);
await page.waitForSelector(".ctl-dialog");
r = await act(page, "control/stop-agents", () => page.click(".ctl-dialog button:has-text('Stop them')"));
if (MOCK) {
  check(r.via === "service" && r.data.ok === true && r.data.stopped?.length === 3, `desktop: Stop all agents goes to the control service (${r.via}, stopped ${r.data.stopped})`);
  check(await shows(page, NOTE, r.data.text), `desktop: its text is shown as is (${r.data.text})`);
  check((await tone(page, NOTE)) !== "err", "desktop: ... as a success");
} else {
  await page.waitForSelector(NOTE, { timeout: 8000 });
  check(/Stopped/.test(await page.locator(NOTE).innerText()), "desktop: Stop all agents stops them");
}
await fits(page, NOTE, "desktop: Stop all agents result");
await page.screenshot({ path: `${OUT}/controls-desktop-stopped-all.png` });

if (MOCK) {
  // a wedged brain: the control service forces the stop and says so
  await mock({ mode: "wedged" });
  r = await act(page, "control/hold", () => page.click(`${PANEL} button:has-text('Stop Aetheris')`));
  check(r.via === "service" && r.data.path === "forced" && /didn't answer/.test(r.data.text) && /restarted hard/.test(r.data.text), "desktop: a wedged brain's stop is forced");
  check(await shows(page, NOTE, r.data.text), "desktop: the forced stop's honest text is shown as is");
  await fits(page, NOTE, "desktop: forced stop result");
  await page.screenshot({ path: `${OUT}/controls-desktop-forced.png` });
  r = await act(page, "control/hold", () => page.click(`${PANEL} button:has-text('Resume')`));
  await page.waitForSelector(".ctl-hold", { state: "detached", timeout: 8000 });
  check(r.data.path === "forced" && (await shows(page, NOTE, r.data.text)), `desktop: Resume with a wedged brain says how (${r.data.text})`);

  // the control service DOWN: the same actions go to the brain's own routes and still work
  await mock({ mode: "down", reset_workers: true });
  const before = (await mock()).brain.hits;
  await page.reload();
  await page.waitForSelector(`${PANEL} button:has-text('Stop all agents (3)')`, { timeout: 15000 });
  r = await act(page, "control/hold", () => page.click(`${PANEL} button:has-text('Stop Aetheris')`));
  check(r.via === "brain" && r.status === 200, `desktop: with the control service down, Stop Aetheris falls back to the brain (${r.via} ${r.status})`);
  await page.waitForSelector(NOTE, { timeout: 8000 });
  check(/^(Stopped\.|Nothing was running\.)/.test(await page.locator(NOTE).innerText()), `desktop: ... and says what it did (${await page.locator(NOTE).innerText()})`);
  await page.waitForSelector(".ctl-hold", { timeout: 8000 });
  check(await page.isVisible(".dk-status__hold"), "desktop: ... the hold is on");
  await page.screenshot({ path: `${OUT}/controls-desktop-fallback-stop.png` });
  r = await act(page, "control/hold", () => page.click(`${PANEL} button:has-text('Resume')`));
  await page.waitForSelector(".ctl-hold", { state: "detached", timeout: 8000 });
  check(r.via === "brain", "desktop: ... Resume falls back to the brain and ends the hold");
  await page.click(`${PANEL} button:has-text('Stop all agents')`);
  await page.waitForSelector(".ctl-dialog");
  check((await page.locator(".ctl-dialog__list li").count()) === 3, "desktop: ... Stop all agents still asks, listing 3");
  r = await act(page, "control/stop-agents", () => page.click(".ctl-dialog button:has-text('Stop them')"));
  check(r.via === "brain" && r.data.ok === true, `desktop: ... and falls back to the brain (${r.via})`);
  check(await shows(page, NOTE, r.data.text), `desktop: ... its text is shown (${r.data.text})`);
  const after = (await mock()).brain.hits;
  check((after["control/hold"] ?? 0) - (before["control/hold"] ?? 0) === 2 && (after["control/stop-agents"] ?? 0) - (before["control/stop-agents"] ?? 0) === 1, `desktop: the brain served them (${JSON.stringify(after)})`);
  await page.screenshot({ path: `${OUT}/controls-desktop-fallback-stopped-all.png` });

  // the control service answering with errors: shown as errors, in its own words
  await mock({ mode: "up", reset_workers: true });
  await page.reload();
  await page.waitForSelector(`${PANEL} button:has-text('Stop all agents (3)')`, { timeout: 15000 });
  await act(page, "control/hold", () => page.click(`${PANEL} button:has-text('Stop Aetheris')`));
  await page.waitForSelector(".ctl-hold", { timeout: 8000 });
  await mock({ mode: "error" });
  r = await act(page, "control/hold", () => page.click(`${PANEL} button:has-text('Resume')`));
  check(r.via === "service" && r.status === 503, `desktop: a failed Resume is the control service's 503 (${r.via} ${r.status})`);
  check(await shows(page, NOTE, r.data.error), `desktop: ... its error is shown as is (${r.data.error})`);
  check((await tone(page, NOTE)) === "err" && (await page.isVisible(".ctl-hold")), "desktop: ... as an error, and the hold stays on");
  r = await act(page, "control/hold", () => page.click(`${PANEL} button:has-text('Stop Aetheris')`));
  check(r.via === "service" && r.status === 200 && r.data.ok === false, "desktop: a Stop that could do nothing is ok: false");
  check(await shows(page, NOTE, r.data.text), "desktop: ... its text is shown as is");
  check((await tone(page, NOTE)) === "err", "desktop: ... as an error");
  await fits(page, NOTE, "desktop: failed stop result");
  await page.screenshot({ path: `${OUT}/controls-desktop-error-stop.png` });
  await page.click(`${PANEL} button:has-text('Stop all agents')`);
  await page.waitForSelector(".ctl-dialog");
  r = await act(page, "control/stop-agents", () => page.click(".ctl-dialog button:has-text('Stop them')"));
  check(r.via === "service" && r.data.ok === false && /LEFT/.test(r.data.text), "desktop: Stop all agents leaving a process is ok: false");
  check(await shows(page, ".ctl-dialog .up__note--err", r.data.text), `desktop: ... the dialog stays open with its text (${r.data.text})`);
  await fits(page, ".ctl-dialog .up__note--err", "desktop: Stop all agents error");
  await page.screenshot({ path: `${OUT}/controls-desktop-error-stop-all.png` });
  await page.click(".ctl-dialog button:has-text('Cancel')");
  await mock({ mode: "up", reset_workers: true, resume: true });
}

// the phone layout (390x844)
const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, storageState: await ctx.storageState() });
const p = await phone.newPage();
p.on("pageerror", (e) => errors.push(String(e)));
await p.goto(`${BASE}/chat`);
await p.waitForSelector(".rail .ctl-bar", { timeout: 15000 });
check(await p.isVisible(".rail button:has-text('Stop Aetheris')"), "phone: Stop Aetheris in the list");
check(await p.isVisible(".rail button:has-text('Stop all agents')"), "phone: Stop all agents in the list");
await p.screenshot({ path: `${OUT}/controls-phone-list.png` });
const LNOTE = ".rail .ctl-bar__note";
const HNOTE = ".main .bar-note .ctl-bar__note";
if (MOCK) {
  r = await act(p, "control/hold", () => p.click(".rail .ctl-bar button:has-text('Stop Aetheris')"));
  check(r.via === "service" && (await shows(p, LNOTE, r.data.text)), `phone: Stop Aetheris in the list, the control service's text as is (${r.data.text})`);
  await fits(p, LNOTE, "phone: list Stop result");
  await p.waitForSelector(".rail .ctl-hold", { timeout: 8000 });
  await p.screenshot({ path: `${OUT}/controls-phone-list-stopped.png` });
  r = await act(p, "control/hold", () => p.click(".rail .ctl-hold button:has-text('Resume')"));
  await p.waitForSelector(".rail .ctl-hold", { state: "detached", timeout: 8000 });
  check(r.via === "service", "phone: Resume from the hold banner");
  await p.click(".rail .ctl-bar button:has-text('Stop all agents')");
  await p.waitForSelector(".ctl-dialog");
  const pi = await p.locator(".ctl-dialog__list li").allInnerTexts();
  check(pi.length === 3 && ["lapboard", "aetheris-app", "infra"].every((n) => pi.some((i) => i.startsWith(n))), `phone: Stop all agents asks first, listing them (${pi.join("; ")})`);
  await fits(p, ".ctl-dialog", "phone: the confirmation");
  await p.screenshot({ path: `${OUT}/controls-phone-confirm-stop-all.png` });
  await p.click(".ctl-dialog button:has-text('Cancel')");
}
await p.goto(`${BASE}/chat/main`);
await p.waitForSelector(".bar .ctl-bar button", { timeout: 15000 });
check(true, "phone: Stop in the main thread's header");
await p.screenshot({ path: `${OUT}/controls-phone-main.png` });
if (MOCK) {
  // the header's Stop: the result drops below the header (it used to be hidden), the long forced text included
  await mock({ mode: "wedged" });
  r = await act(p, "control/hold", () => p.click(".bar .ctl-bar button:has-text('Stop Aetheris')"));
  check(r.data.path === "forced" && (await shows(p, HNOTE, r.data.text)) && (await p.isVisible(HNOTE)), "phone: the header's Stop shows the forced stop's text as is");
  await fits(p, HNOTE, "phone: header forced stop result");
  await p.screenshot({ path: `${OUT}/controls-phone-main-forced.png` });
  r = await act(p, "control/hold", () => p.click(".main .ctl-hold button:has-text('Resume')"));
  await p.waitForSelector(".main .ctl-hold", { state: "detached", timeout: 8000 });
  check(r.via === "service", "phone: Resume from the main thread's hold banner");
  await p.waitForTimeout(6500);   // the note fades

  await mock({ mode: "error" });
  r = await act(p, "control/hold", () => p.click(".bar .ctl-bar button:has-text('Stop Aetheris')"));
  check(r.data.ok === false && (await shows(p, HNOTE, r.data.text)) && (await tone(p, HNOTE)) === "err", "phone: a Stop that could do nothing shows its text as an error");
  await fits(p, HNOTE, "phone: header failed stop result");
  await p.screenshot({ path: `${OUT}/controls-phone-main-error.png` });

  await mock({ mode: "down" });
  r = await act(p, "control/hold", () => p.click(".bar .ctl-bar button:has-text('Stop Aetheris')"));
  check(r.via === "brain" && r.status === 200, `phone: with the control service down, the header's Stop falls back to the brain (${r.via})`);
  await p.waitForSelector(".main .ctl-hold", { timeout: 8000 });
  check(/^(Stopped\.|Nothing was running\.)/.test((await p.locator(HNOTE).innerText().catch(() => "")).trim()), "phone: ... and says what it did");
  await fits(p, HNOTE, "phone: header fallback stop result");
  await p.screenshot({ path: `${OUT}/controls-phone-main-fallback.png` });
  r = await act(p, "control/hold", () => p.click(".main .ctl-hold button:has-text('Resume')"));
  await p.waitForSelector(".main .ctl-hold", { state: "detached", timeout: 8000 });
  check(r.via === "brain", "phone: ... Resume falls back to the brain");
  await mock({ mode: "up", reset_workers: true, resume: true });
}

check(!errors.length, `no page errors${errors.length ? `: ${errors.join(" | ")}` : ""}`);
await browser.close();
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
