// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
// Guests and group rooms end to end against the mock backend (docs/groups.md):
//   MOCK_PORT=8797 node scripts/mock-backend.mjs; GUEST_RECHECK_MS=1000 pnpm dev -p 3100
//   BASE=http://localhost:3100 OUT=/tmp node e2e/groups.mjs
// The owner makes two groups and two guests; guest A signs in through the invite (password), sees the room, writes
// to an agent and gets its reply; guest B and the owner write too, and A sees both with their sender tags. Then A
// is refused everything that isn't theirs (404 / 401 / sign-in redirect), and suspending A closes the open stream
// within 5 s and the next request is 401.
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
const other = `other-${run}`;
check((await api("/api/groups", { action: "create", name: `Family ${run}`, id: fam })).status === 200, "owner creates a group");
await api("/api/groups", { action: "agents", gid: fam, projects: ["lapboard", "aetheris-app"] });
await api("/api/groups", { action: "default", gid: fam, project: "lapboard" });
await api("/api/groups", { action: "create", name: `Other ${run}`, id: other });
await api("/api/groups", { action: "agents", gid: other, projects: ["infra"] });
const a = await api("/api/guests", { action: "create", name: `Guest A ${run}`, groups: [fam] });
const b = await api("/api/guests", { action: "create", name: `Guest B ${run}`, groups: [fam] });
check(!!a.body.invite?.url && !!b.body.invite?.url, "invite links for both guests");
const state = await api("/api/groups");
check(state.body.groups.find((g) => g.id === fam)?.sync?.ok === true, "the group's snapshot reached the backend");

async function guestSignIn(invite, name, device) {
  const ctx = await browser.newContext(device ? { ...devices[device] } : { viewport: { width: 393, height: 852 } });
  const p = await ctx.newPage();
  await p.goto(local(invite));
  await p.click("text=Accept the invite");
  await p.click("text=Use a password instead").catch(() => {});
  await p.fill("#gpw", "a long guest password");
  await p.click("text=Save and continue");
  await p.waitForURL(new RegExp(`/g/${fam}$`), { timeout: 30000 });
  return p;
}
const ga = await guestSignIn(a.body.invite.url, `Guest A ${run}`, "iPhone 15");
check(true, "guest A signs in through the invite (password) and lands in the room");
const gb = await guestSignIn(b.body.invite.url, `Guest B ${run}`);

await ga.fill("textarea[aria-label=Message]", "Hello, can you check the launcher build?");
await ga.click("button:has-text('Send')");
await ga.waitForSelector("article[data-actor=agent]", { timeout: 15000 });
const agentTag = await ga.textContent("article[data-actor=agent] .g-tag");
check(/Lapboard|lapboard/i.test(agentTag ?? "") && /agent/.test(agentTag ?? ""), `the agent's reply is tagged (${agentTag})`);

await gb.fill("textarea[aria-label=Message]", "Note from B: I'm here too");
await gb.selectOption("select[aria-label='Send to']", "room");
await gb.click("button:has-text('Send')");
const sent = await api(`/api/a/threads/${encodeURIComponent(`group:${fam}`)}/messages`, { text: "Ari here: thanks both", client_id: `o-${run}`, to: "worker" });
check(sent.status === 202, `the owner posts in the room as Ari (${sent.status})`);
await ga.waitForSelector(`article:has-text("Note from B")`, { timeout: 10000 });
await ga.waitForSelector(`article[data-actor=owner]:has-text("Ari here")`, { timeout: 10000 });
check((await ga.textContent("article[data-actor=owner] .g-tag"))?.includes("Ari"), "guest A sees the owner's message tagged Ari");
check((await ga.textContent(`article:has-text("Note from B") .g-tag`))?.includes(`Guest B ${run}`), "guest A sees guest B's message with B's tag");
await ga.screenshot({ path: `${OUT}/guest-room.png` });

// The owner sees the room in the chat with everyone's tags.
const rooms = await api("/api/a/threads");
check(rooms.body.threads.some((t) => t.id === `group:${fam}` && t.kind === "group"), "the owner's thread list has the room");
await owner.goto(`${BASE}/chat/${encodeURIComponent(`group:${fam}`)}`);
await owner.waitForTimeout(2500);
await owner.screenshot({ path: `${OUT}/owner-room.png` });

// Everything else is closed to guest A.
const probe = (url) => ga.evaluate(async (u) => (await fetch(u)).status, url);
check((await probe(`/api/g/groups/${other}/events`)) === 404, "another group's room: 404");
check((await probe(`/api/g/groups/nope/events`)) === 404, "a group that doesn't exist: 404");
check((await probe("/api/a/threads")) === 401, "the owner's API: 401");
check((await probe(`/api/g/groups/${other}/files/att_0123456789abcdef`)) === 404, "another room's file: 404");
check((await probe("/api/groups")) === 401, "the owner's admin API: 401");
const settings = await ga.goto(`${BASE}/settings`);
check(ga.url().includes("/login"), `the owner's pages send a guest to the owner sign-in (${settings?.status()})`);
await ga.goto(`${BASE}/g/${fam}`);

// Suspend while A's stream is open: it closes within 5 s and the next request is 401.
const closedIn = ga.evaluate(() => new Promise((ok) => {
  const t0 = Date.now();
  const es = new EventSource("/api/g/stream");
  es.onopen = () => window.__open = true;
  es.onerror = () => { es.close(); ok(Date.now() - t0); };
  setTimeout(() => ok(-1), 20000);
}));
await ga.waitForFunction(() => window.__open === true, null, { timeout: 10000 });
const t0 = Date.now();
await api("/api/guests", { action: "suspend", id: a.body.id });
const ms = await closedIn;
check(ms > 0 && Date.now() - t0 < 5000, `suspending closes the open stream in under 5 s (${Date.now() - t0} ms)`);
check((await probe("/api/g/me")) === 401, "after suspending, the next request is 401");

await browser.close();
console.log(failed ? `${failed} FAILED` : "ALL PASS");
process.exit(failed ? 1 : 0);
