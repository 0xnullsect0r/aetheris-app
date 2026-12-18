// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
// Devices end to end against the mock backend: a desktop pairs, opens its channel, shows online in
// Settings → Devices, is granted exec there (password, as this instance has no passkey), reconnects
// with the new scope, gets a request and answers it; usage, stt and a document attachment.
//   MOCK_PORT=8797 node scripts/mock-backend.mjs; DEVICE_RECHECK_MS=1000 pnpm dev -p 3100
//   BASE=http://localhost:3100 OUT=/tmp node e2e/devices.mjs
import { chromium } from "@playwright/test";

const BASE = process.env.BASE || "http://localhost:3000";
const OUT = process.env.OUT || "/tmp";
const PW = process.env.PW || "correct horse battery";
let failed = 0;
const check = (ok, what) => {
  console.log(`${ok ? "PASS" : "FAIL"} ${what}`);
  if (!ok) failed++;
};

const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
await page.goto(`${BASE}/setup`);
if (page.url().includes("/setup")) {
  await page.fill("#name", "Ari");
  await page.fill("#password", PW);
  await page.click("text=Create the owner");
  await page.waitForTimeout(1500);
  if (await page.isVisible("text=Later")) await page.click("text=Later");
} else {
  await page.goto(`${BASE}/login`);
  await page.fill("#password", PW);
  await page.click("form button:has-text('Sign in')");
}
await page.waitForURL(/\/chat/, { timeout: 60000 });

// The owner makes a desktop code; the desktop (plain fetch, like eDEX-DE) pairs with it.
const code = await page.evaluate(async () => (await (await fetch("/api/devices", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "pair", kind: "desktop", ttlDays: 90 }) })).json()).code);
const paired = await (await fetch(`${BASE}/api/device/pair`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code, name: "laptop", kind: "desktop" }) })).json();
check(paired.device?.kind === "desktop" && paired.device.scopes.join(" ") === "chat status notify", `desktop pairs with chat status notify (${paired.device?.scopes})`);
check(paired.device.expires_at > Date.now() / 1000 + 89 * 86400, "a 90-day token");
const H = { authorization: `Bearer ${paired.token}` };

/** Opens the device channel; resolves events as they come. */
function channel() {
  const ctl = new AbortController();
  const events = [];
  let wake = () => {};
  const done = (async () => {
    const r = await fetch(`${BASE}/api/device/channel?caps=exec,screenshot,clipboard,notify,open_url`, { headers: H, signal: ctl.signal });
    const reader = r.body.getReader();
    let buf = "";
    for (;;) {
      const { done: d, value } = await reader.read().catch(() => ({ done: true }));
      if (d) break;
      buf += new TextDecoder().decode(value);
      let i;
      while ((i = buf.indexOf("\n\n")) >= 0) {
        const frame = buf.slice(0, i);
        buf = buf.slice(i + 2);
        const data = frame.split("\n").find((l) => l.startsWith("data: "));
        if (data) {
          events.push(JSON.parse(data.slice(6)));
          wake();
        }
      }
    }
  })();
  const next = async (kind, ms = 8000) => {
    const t0 = Date.now();
    for (;;) {
      const e = events.find((x) => x.kind === kind && !x.taken);
      if (e) return (e.taken = true), e;
      if (Date.now() - t0 > ms) return null;
      await new Promise((r) => ((wake = r), setTimeout(r, 200)));
    }
  };
  return { next, close: () => ctl.abort(), done };
}

let ch = channel();
const hello = await ch.next("hello");
check(hello?.data.device.actions.join(" ") === "notify", `channel hello: only notify may be asked before a grant (${hello?.data.device.actions})`);

// Settings → Devices: online, its caps, the grants.
await page.goto(`${BASE}/settings`);
await page.waitForSelector(".device");
const row = page.locator(".device", { hasText: "laptop" });
check(await row.locator(".device__dot[data-online]").count() === 1, "Settings → Devices shows the desktop online");
check((await row.textContent()).includes("can: exec, screenshot, clipboard, notify, open_url"), "and what it can do");
await page.screenshot({ path: `${OUT}/devices-online.png`, fullPage: true });

// Granting exec without the password is refused; with it, it's granted.
await row.locator("[role=switch]").first().click();
await page.waitForSelector(".err", { timeout: 5000 });
check((await page.textContent(".err")).includes("password"), "granting exec asks for the password (no passkey on this instance)");
await page.fill("input[type=password]", PW);
await row.locator("[role=switch]").first().click();
await page.waitForFunction(() => document.querySelector(".device [role=switch]")?.getAttribute("aria-checked") === "true", null, { timeout: 8000 });
check(true, "exec granted after the password");
await page.screenshot({ path: `${OUT}/devices-granted.png`, fullPage: true });

// The old channel closes (scopes changed); a new one may be asked to exec, and gets the demo request.
await ch.done;
check(true, "the channel closed after the grant");
ch = channel();
const hello2 = await ch.next("hello");
check(hello2?.data.device.actions.join(" ") === "exec open_url notify", `reconnected with exec (${hello2?.data.device.actions})`);
const req = await ch.next("request");
check(req?.data.action === "exec" && req.data.args.command === "uname -a", "an exec request arrives on the channel");
const res = await fetch(`${BASE}/api/device/results`, { method: "POST", headers: { ...H, "content-type": "application/json" }, body: JSON.stringify({ rid: req.data.rid, status: "denied" }) });
check(res.status === 200, "the desktop answers it (denied)");

// Usage, stt, a document; a scope it lacks.
const usage = await (await fetch(`${BASE}/api/a/usage`, { headers: H })).json();
check(Array.isArray(usage.candidates), "GET usage is forwarded");
const prio = await fetch(`${BASE}/api/a/usage/priority`, { method: "PUT", headers: { ...H, "content-type": "application/json" }, body: JSON.stringify({ projects: ["lapboard"] }) });
check(prio.status === 200 && (await prio.json()).priority_projects[0] === "lapboard", "PUT usage/priority is forwarded");
const stt = await (await fetch(`${BASE}/api/a/stt`, { method: "POST", headers: { ...H, "content-type": "audio/ogg" }, body: new Uint8Array(400) })).json();
check(stt.text === "this is what you said", "POST stt returns text");
const att = await (await fetch(`${BASE}/api/a/attachments`, { method: "POST", headers: { ...H, "content-type": "text/plain", "x-filename": "clipboard.txt" }, body: "copied from the terminal" })).json();
check(att.attachment?.mime === "text/plain", "a clipboard snippet uploads as text");
const sent = await fetch(`${BASE}/api/a/threads/main/messages`, { method: "POST", headers: { ...H, "content-type": "application/json" }, body: JSON.stringify({ text: "Here's what I copied", attachments: [att.attachment.id], client_id: "c-dev-1" }) });
check(sent.status === 202 || sent.status === 200, "and goes with a message");
await page.goto(`${BASE}/chat/main`);
await page.waitForSelector(".docs__item", { timeout: 10000 });
check((await page.textContent(".docs__item")).includes("clipboard.txt"), "the chat shows it as a document chip");
await page.screenshot({ path: `${OUT}/devices-doc-chip.png` });

// Revoking: the channel closes and the token stops working.
await page.goto(`${BASE}/settings`);
page.once("dialog", (d) => void d.accept());
await page.locator(".device", { hasText: "laptop" }).locator("button:has-text('Unpair')").click();
await ch.done;
check(true, "unpairing closes the channel");
check((await fetch(`${BASE}/api/a/threads`, { headers: H })).status === 401, "and the token gets 401");

await browser.close();
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
