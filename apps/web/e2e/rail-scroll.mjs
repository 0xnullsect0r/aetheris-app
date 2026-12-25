// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
// The desktop sidebar keeps its scroll position and its folded groups across polls (Ari, 2026-12-25: scrolled down,
// it jumped back to the top every few seconds). Against the mock backend with a long project list:
//   MOCK_PORT=8857 MOCK_EXTRA_PROJECTS=40 node scripts/mock-backend.mjs
//   AETHERIS_API_URL=http://localhost:8857 pnpm dev -p 3157
//   BASE=http://localhost:3157 node e2e/rail-scroll.mjs   (SAMPLE_S=45: how long each case watches; creates the owner if needed)
// Makes groups (one nested, one folded), scrolls `.dk-rail__list` to the bottom and then to the middle, and samples
// scrollTop every 500 ms through several 10 s control polls; also tags every `.g-tree` node and checks it's still
// the same DOM node afterwards (no remounts), and that the folded group stays folded.
import { chromium } from "@playwright/test";

const BASE = process.env.BASE || "http://localhost:3000";
const OUT = process.env.OUT || "/tmp";
const PW = process.env.PW || "correct horse battery";
const SAMPLE_S = Number(process.env.SAMPLE_S || 45);
let failed = 0;
const check = (ok, what) => {
  console.log(`${ok ? "PASS" : "FAIL"} ${what}`);
  if (!ok) failed++;
};
const run = Date.now().toString(36).slice(-4);

const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 1440, height: 700 } })).newPage();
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
await page.waitForURL(/\/chat/, { timeout: 60000 });
const api = (url, body) => page.evaluate(async ([u, b]) => {
  const r = await fetch(u, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) });
  return r.status;
}, [url, body]);

// groups: 5 with 3 agents each, the last one nested in the first; agents from the mock's proj-NN
const gids = [];
for (let g = 0; g < 5; g++) {
  const id = `rs${g}-${run}`;
  gids.push(id);
  await api("/api/groups", { action: "create", name: `Group ${g} ${run}`, id });
  const projects = [1, 2, 3].map((k) => `proj-${String(g * 3 + k).padStart(2, "0")}`);
  await api("/api/groups", { action: "agents", gid: id, projects });
}
check((await api("/api/groups", { action: "parent", gid: gids[4], parent: gids[0] })) === 200, "a nested group");
await page.reload();
await page.waitForSelector(".dk-rail .g-tree", { timeout: 20000 });
await page.waitForTimeout(2000);

const list = page.locator(".dk-rail__list").first();
const dims = await list.evaluate((el) => ({ sh: el.scrollHeight, ch: el.clientHeight }));
check(dims.sh > dims.ch * 2, `the rail scrolls (scrollHeight ${dims.sh}, clientHeight ${dims.ch})`);

// fold Group 1; it should stay folded
const folded = page.locator(`.dk-rail details.g-tree[data-group="${gids[1]}"]`);
await folded.locator(":scope > summary").click();
check(!(await folded.evaluate((d) => d.open)), "a group folds");

// tag the nodes, and count removed .g-tree nodes and list changes from now on
await page.evaluate(() => {
  const w = window;
  w.__rs = { removed: 0 };
  document.querySelectorAll(".dk-rail .g-tree").forEach((n) => { n.__rsTag = true; });
  document.querySelector(".dk-rail__list").__rsTag = true;
  new MutationObserver((ms) => {
    for (const m of ms) for (const n of m.removedNodes) if (n instanceof Element && (n.matches(".g-tree") || n.querySelector(".g-tree"))) w.__rs.removed++;
  }).observe(document.querySelector(".dk-rail"), { childList: true, subtree: true });
});

async function watch(name, where) {
  const target = await list.evaluate((el, w) => {
    el.scrollTop = w === "bottom" ? el.scrollHeight : Math.round((el.scrollHeight - el.clientHeight) / 2);
    return el.scrollTop;
  }, where);
  const removed0 = await page.evaluate(() => window.__rs.removed);
  const trace = [];
  const t0 = Date.now();
  while (Date.now() - t0 < SAMPLE_S * 1000) {
    await page.waitForTimeout(500);
    trace.push({ t: ((Date.now() - t0) / 1000).toFixed(1), top: await list.evaluate((el) => Math.round(el.scrollTop)) });
  }
  const jumps = trace.filter((s, i) => Math.abs(s.top - (i ? trace[i - 1].top : target)) > 20);
  const state = await page.evaluate(() => {
    const nodes = [...document.querySelectorAll(".dk-rail .g-tree")];
    return { nodes: nodes.length, fresh: nodes.filter((n) => !n.__rsTag).length, listSame: !!document.querySelector(".dk-rail__list").__rsTag, removed: window.__rs.removed };
  });
  const tops = trace.map((s) => s.top);
  console.log(`  ${name}: target ${target}; scrollTop min ${Math.min(...tops)} max ${Math.max(...tops)}; ${jumps.length} jumps${jumps.length ? ` at ${jumps.slice(0, 8).map((j) => `${j.t}s→${j.top}`).join(", ")}` : ""}`);
  console.log(`  ${name}: .g-tree nodes ${state.nodes}, new (remounted) ${state.fresh}, removed during the case ${state.removed - removed0}, same list element ${state.listSame}`);
  check(jumps.length === 0 && tops.every((t) => Math.abs(t - target) <= 20), `${name}: the rail stays where it was scrolled for ${SAMPLE_S} s`);
  check(state.fresh === 0 && state.removed === removed0 && state.listSame, `${name}: no group remounts`);
  check(!(await folded.evaluate((d) => d.open)), `${name}: the folded group stays folded`);
  await page.screenshot({ path: `${OUT}/rail-scroll-${where}.png` });
}

await watch("bottom", "bottom");
await watch("middle", "middle");
check(!errors.length, `no page errors${errors.length ? `: ${errors.slice(0, 3).join(" | ")}` : ""}`);
await browser.close();
console.log(failed ? `${failed} FAILED` : "ALL PASSED");
process.exit(failed ? 1 : 0);
