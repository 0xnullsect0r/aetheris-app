// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
// Guests end to end against the mock backend (docs/groups.md):
//   MOCK_PORT=8797 node scripts/mock-backend.mjs; GUEST_RECHECK_MS=1000 pnpm dev -p 3100
//   BASE=http://localhost:3100 OUT=/tmp node e2e/groups.mjs   (MOCK=http://localhost:8797: the mock, for its seed hook)
// The owner makes a group with a subgroup and a guest in both. The guest signs in through the invite and sees the
// owner's chat layout with a left-nav tree (Family > its agents, Family > LGI > its agents). Clicking an agent opens
// a direct conversation: the guest writes, the agent answers, nothing is addressed by hand. A message to another
// agent doesn't show in this conversation; the owner's message to this agent does, as the owner's. Everything that
// isn't the guest's is refused, and suspending the guest closes the open stream within 5 s. A 535-message conversation
// pages back on scroll-up to its first message; an agent that leaves the group keeps its conversation, read-only.
import { chromium, devices } from "@playwright/test";

const BASE = process.env.BASE || "http://localhost:3000";
const OUT = process.env.OUT || "/tmp";
const PW = process.env.PW || "correct horse battery";
const MOCK = process.env.MOCK || "http://localhost:8797";   // the mock backend itself (its test hooks)
const MOCK_TOKEN = process.env.AETHERIS_APP_TOKEN || "dev-token";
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

const fam = `fam-${run}`;
const lgi = `lgi-${run}`;
const other = `other-${run}`;
check((await api("/api/groups", { action: "create", name: `Family ${run}`, id: fam })).status === 200, "owner creates a group");
await api("/api/groups", { action: "agents", gid: fam, projects: ["lapboard", "aetheris-app"] });
await api("/api/groups", { action: "create", name: `LGI ${run}`, id: lgi });
await api("/api/groups", { action: "agents", gid: lgi, projects: ["infra"] });
check((await api("/api/groups", { action: "parent", gid: lgi, parent: fam })).status === 200, "a subgroup inside the group");
check((await api("/api/groups", { action: "parent", gid: fam, parent: lgi })).status === 400, "no cycles");
await api("/api/groups", { action: "create", name: `Other ${run}`, id: other });
await api("/api/groups", { action: "agents", gid: other, projects: ["route-planner"] });
await api("/api/groups", { action: "create", name: `Empty ${run}`, id: `empty-${run}` });
// the owner's sidebar: groups as a tree with each room and its agents; a group with no agents still renders
await owner.reload();
const ownerFam = owner.locator(`.dk-rail details.g-tree:has(> summary:has-text("Family ${run}"))`).first();
await ownerFam.waitFor({ timeout: 15000 });
check(await ownerFam.locator(`.dk-row:has-text("Family ${run} room")`).first().isVisible(), "owner: the group's room row is in its tree");
const ownerEmpty = owner.locator(`.dk-rail details.g-tree:has(> summary:has-text("Empty ${run}"))`);
check(await ownerEmpty.locator("text=no agents yet").isVisible(), "owner: a group with no agents says so");
await owner.screenshot({ path: `${OUT}/owner-groups-tree.png` });
const a = await api("/api/guests", { action: "create", name: `Guest A ${run}`, groups: [fam, lgi] });
check(!!a.body.invite?.url, "invite link for the guest");

const ctx = await browser.newContext({ ...devices["iPhone 15"] });
const ga = await ctx.newPage();
await ga.goto(local(a.body.invite.url));
await ga.click("text=Accept the invite");
await ga.click("text=Use a password instead").catch(() => {});
await ga.fill("#gpw", "a long guest password");
await ga.click("text=Save and continue");
await ga.waitForURL(/\/g$/, { timeout: 30000 });
check(await ga.isVisible("nav.rail"), "the guest gets the owner's layout (the rail)");
const famNode = ga.locator(`details.g-tree[data-depth="0"]:has(> summary:has-text("Family ${run}"))`);
check(await famNode.isVisible(), "the tree has the group");
check(await famNode.locator(`details.g-tree[data-depth="1"] > summary:has-text("LGI ${run}")`).isVisible(), "the subgroup nests inside it");
const famLinks = await famNode.locator(":scope > .g-tree__body > .g-tree__agent a.tlink .tlink__name").allTextContents();
check(JSON.stringify(famLinks.sort()) === JSON.stringify(["aetheris-app", "lapboard"]), `the group's agents (${famLinks})`);
check(!(await ga.isVisible(`text=Other ${run}`)) && !(await ga.isVisible("text=route-planner")), "nothing of other groups");
await ga.screenshot({ path: `${OUT}/guest-tree.png` });
// the group's shared room is in the tree too (before its agents), and opens
const roomRow = famNode.locator(`:scope > .g-tree__body > a.tlink:has-text("Family ${run} room")`);
check(await roomRow.isVisible(), "the guest sees the group's shared room");
await roomRow.click();
await ga.waitForURL(new RegExp(`/g/${fam}$`));
check((await ga.textContent(".bar__title")) === `Family ${run} room`, "the room opens as its own conversation");
await ga.click("header.bar a.back");

await famNode.locator(':scope > .g-tree__body > .g-tree__agent a.tlink:has-text("lapboard")').click();
await ga.waitForURL(new RegExp(`/g/${fam}/lapboard$`));
check((await ga.textContent(".bar__title")) === "lapboard", "clicking an agent opens its conversation");
await ga.fill("textarea[aria-label=Message]", "Hello, can you check the launcher build?");
await ga.keyboard.press("Enter");
await ga.waitForSelector(".convo .msg:not(.msg--user) .msg__who:has-text('lapboard')", { timeout: 15000 });
check(await ga.isVisible(".convo .msg--user:has-text('check the launcher build')"), "the guest's message shows as theirs (You)");
check(await ga.isVisible(".convo .msg:has-text('Thanks Guest A')"), "the agent answers in the conversation, no addressing");
check(!(await ga.isVisible("text=No agent addressed")), "never 'No agent addressed'");

await ga.screenshot({ path: `${OUT}/guest-chat.png` });
// each agent is its own conversation: the other agent's chat doesn't show this one
await ga.click("header.bar a.back");   // on a phone the list and the chat take turns, as in the owner's app
await famNode.locator(':scope > .g-tree__body > .g-tree__agent a.tlink:has-text("aetheris-app")').click();
await ga.waitForURL(new RegExp(`/g/${fam}/aetheris-app$`));
await ga.waitForTimeout(1000);
check(!(await ga.isVisible("text=check the launcher build")), "another agent's conversation is separate");

// a long conversation (535 messages: more than the backend's 500 a page) loads its older pages on scroll-up, all of it;
// 5 of them were copied in later (high ids, old times) and still show first
const seeded = await fetch(`${MOCK}/app/v1/mock/seed`, { method: "POST", headers: { authorization: `Bearer ${MOCK_TOKEN}`, "content-type": "application/json" }, body: JSON.stringify({ thread: `group:${fam}/aetheris-app`, count: 530, copied: 5, guest: `Guest A ${run}` }) }).then((r) => r.ok).catch(() => false);
check(seeded, "the mock seeds a 535-message conversation");
await ga.reload();
await ga.waitForSelector(".convo .msg:has-text('seed 530')", { timeout: 15000 });
const shown = () => ga.evaluate(() => [...document.querySelectorAll(".convo .msg")].map((m) => m.textContent ?? ""));
check(!(await shown()).some((t) => /seed 1(?!\d)/.test(t)), "first the newest page only");
check(await ga.isVisible(".convo .notice:has-text('older messages')"), "it says there are older messages");
for (let n = 0; n < 10 && !(await shown()).some((t) => /seed 1(?!\d)/.test(t)); n++) {
  await ga.evaluate(() => { const el = document.querySelector(".g-main .scroll"); if (el) el.scrollTop = 0; });
  await ga.waitForTimeout(700);
}
const all = await shown();
check(all.filter((t) => /seed \d+/.test(t)).length === 530 && all.filter((t) => /copied \d+/.test(t)).length === 5, `scrolling up loads every older page (${all.length} messages)`);
check(/copied 1(?!\d)/.test(all[0] ?? "") && /seed 530(?!\d)/.test(all.at(-1) ?? ""), "copied-in history renders first (by time), the newest last");
check(!(await ga.isVisible(".convo .notice:has-text('older messages')")), "no more older messages once the backend has none");
await ga.screenshot({ path: `${OUT}/guest-paged.png` });

// an agent that leaves the group: its conversation stays, read-only, under the group
await api("/api/groups", { action: "agents", gid: fam, projects: ["aetheris-app"] });
await ga.goto(`${BASE}/g`);
const pastRow = famNode.locator(':scope > .g-tree__body > .g-tree__agent a.tlink:has-text("lapboard")');
await pastRow.waitFor({ timeout: 15000 }).catch(() => {});
check(await pastRow.isVisible(), "a past agent's conversation is still in the tree");
await pastRow.click();
await ga.waitForURL(new RegExp(`/g/${fam}/lapboard$`));
await ga.waitForSelector(".convo .msg--user:has-text('check the launcher build')", { timeout: 15000 }).catch(() => {});
check(await ga.isVisible(".convo .msg--user:has-text('check the launcher build')"), "its history shows");
check(await ga.isVisible(".g-readonly") && !(await ga.isVisible("textarea[aria-label=Message]")), "read-only: a note, no composer");
const posted = await ga.evaluate(async (u) => (await fetch(u, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: "still there?" }) })).status, `/api/g/groups/${fam}/agents/lapboard/messages`);
check(posted === 404, `posting to a past agent is refused (${posted})`);
await ga.screenshot({ path: `${OUT}/guest-past.png` });
await ga.click("header.bar a.back");


const probe = (url) => ga.evaluate(async (u) => (await fetch(u)).status, url);
check((await probe(`/api/g/groups/${other}/events`)) === 404, "another group's room: 404");
check((await probe(`/api/g/groups/${other}/agents/route-planner/events`)) === 404, "another group's agent conversation: 404");
check((await probe(`/api/g/groups/${fam}/agents/infra/events`)) === 404, "an agent not in this group: 404");
check((await probe("/api/a/threads")) === 401, "the owner's API: 401");
check((await probe(`/g/${other}/route-planner`)) === 404, "another group's agent page: 404");
check((await probe(`/g/${fam}/infra`)) === 404, "an agent of the subgroup isn't the group's: 404");
await ga.goto(`${BASE}/settings`);
check(ga.url().includes("/login"), "the owner's pages send a guest to the owner sign-in");
// the probe runs on a plain page (the app itself would move a suspended guest to the sign-in page)
await ga.goto(`${BASE}/g/manifest.webmanifest`);

const closedIn = ga.evaluate(() => new Promise((ok) => {
  const t0 = Date.now();
  const es = new EventSource("/api/g/stream");
  es.onopen = () => (window.__open = true);
  es.onerror = () => { es.close(); ok(Date.now() - t0); };
  setTimeout(() => ok(-1), 20000);
}));
await ga.waitForFunction(() => window.__open === true, null, { timeout: 10000 });
const t0 = Date.now();
await api("/api/guests", { action: "suspend", id: a.body.id });
const ms = await closedIn;
check(ms > 0 && Date.now() - t0 < 5000, `suspending closes the open stream in under 5 s (${Date.now() - t0} ms)`);
check((await probe("/api/g/me")) === 401, "after suspending, the next request is 401");

await owner.goto(`${BASE}/chat/${encodeURIComponent(`group:${fam}`)}`);
await owner.waitForTimeout(2000);
await owner.screenshot({ path: `${OUT}/owner-room.png` });
await browser.close();
console.log(failed ? `${failed} FAILED` : "ALL PASS");
process.exit(failed ? 1 : 0);
