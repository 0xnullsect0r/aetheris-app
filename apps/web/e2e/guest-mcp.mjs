// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
// A guest's AI through the MCP server, end to end against the mock backend (docs/guest-agent.md), with the official
// MCP client: a token scoped to one group lists only it, posts there (tagged with the token's name), gets the agent's
// reply through wait_for_messages; the other group is refused; the token gets 401 on the owner's and devices' routes;
// removing the guest from the group drops it from the token; revoking makes the next call 401.
//   MOCK_PORT=8797 node scripts/mock-backend.mjs; pnpm dev -p 3100
//   BASE=http://localhost:3100 node e2e/guest-mcp.mjs
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { chromium } from "@playwright/test";

const BASE = process.env.BASE || "http://localhost:3000";
const PW = process.env.PW || "correct horse battery";
let failed = 0;
const check = (ok, what) => {
  console.log(`${ok ? "PASS" : "FAIL"} ${what}`);
  if (!ok) failed++;
};
const run = Date.now().toString(36).slice(-4);

const browser = await chromium.launch();
const owner = await (await browser.newContext()).newPage();
await owner.goto(`${BASE}/login`);
await owner.fill("#password", PW);
await owner.click("form button:has-text('Sign in')");
await owner.waitForURL(/\/chat/, { timeout: 60000 });
const api = (url, body) => owner.evaluate(async ([u, b]) => {
  const r = await fetch(u, { method: b === undefined ? "GET" : "POST", headers: { "content-type": "application/json" }, body: b === undefined ? undefined : JSON.stringify(b) });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}, [url, body]);
// token admin needs a fresh confirmation: this instance has no passkey, so the password
await api("/api/reauth", { step: "confirm", password: PW });

const lgi = `lgi-${run}`;
const fam = `fam-${run}`;
await api("/api/groups", { action: "create", name: `LGI ${run}`, id: lgi });
await api("/api/groups", { action: "agents", gid: lgi, projects: ["lapboard", "infra"] });
await api("/api/groups", { action: "default", gid: lgi, project: "lapboard" });
await api("/api/groups", { action: "create", name: `Family ${run}`, id: fam });
await api("/api/groups", { action: "agents", gid: fam, projects: ["lapboard", "infra", "aetheris-app"] });
const g = await api("/api/guests", { action: "create", name: `Guest A ${run}`, groups: [lgi, fam] });
const t = await api("/api/guests", { action: "token-create", id: g.body.id, name: `Guest A's Claude ${run}`, groups: [lgi] });
check(/^agt_/.test(t.body.token ?? ""), "the owner makes an agent token scoped to one group (shown once)");
const token = t.body.token;
const tokenId = t.body.state.guests.find((x) => x.id === g.body.id).tokens[0].id;

const connect = async () => {
  const c = new Client({ name: "e2e", version: "1.0.0" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/api/g/mcp`), { requestInit: { headers: { authorization: `Bearer ${token}` } } }));
  return c;
};
const parse = (r) => JSON.parse(r.content[0].text);
const mcp = await connect();
const tools = (await mcp.listTools()).tools.map((x) => x.name).sort();
check(JSON.stringify(tools) === JSON.stringify(["list_groups", "post_message", "read_messages", "wait_for_messages"]), `four tools (${tools})`);
const groups = parse(await mcp.callTool({ name: "list_groups", arguments: {} }));
check(groups.length === 1 && groups[0].group === lgi, `list_groups shows only its group (${groups.map((x) => x.group)})`);
const posted = parse(await mcp.callTool({ name: "post_message", arguments: { group: lgi, text: "Hi from my AI: is the launcher build green?" } }));
check(posted.ok && posted.event_id > 0, "post_message posts in its group");
const reply = parse(await mcp.callTool({ name: "wait_for_messages", arguments: { group: lgi, after_id: posted.event_id, timeout_s: 20 } }));
check(reply.some((m) => m.from_type === "agent"), `wait_for_messages returns the agent's reply (${reply.map((m) => m.from).join(", ")})`);
const history = parse(await mcp.callTool({ name: "read_messages", arguments: { group: lgi, limit: 10 } }));
const mine = history.find((m) => m.id === posted.event_id);
check(mine?.from === `Guest A's Claude ${run}` && mine?.from_type === "guest_agent", `its message is tagged with the token's name (${mine?.from})`);
const other = await mcp.callTool({ name: "post_message", arguments: { group: fam, text: "sneaky" } });
check(other.isError === true, "posting to a group outside the token's is refused");
const rest = await fetch(`${BASE}/api/g/groups/${fam}/messages`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify({ text: "sneaky" }) });
check(rest.status === 404, `…and is a 404 on the REST route (${rest.status})`);
for (const p of ["/api/a/threads", "/api/devices", "/api/device/me", "/api/settings", "/api/groups"]) {
  const r = await fetch(`${BASE}${p}`, { headers: { authorization: `Bearer ${token}` } });
  check(r.status === 401, `the token on ${p}: ${r.status}`);
}
const cookieMcp = await owner.evaluate(async () => (await fetch("/api/g/mcp", { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: "{}" })).status);
check(cookieMcp === 401, `the MCP server refuses a browser session (${cookieMcp})`);

await api("/api/guests", { action: "groups", id: g.body.id, groups: [fam] });
const after = parse(await mcp.callTool({ name: "list_groups", arguments: {} }));
check(after.length === 0, "removing the guest from the group drops it from the token too");
await api("/api/guests", { action: "token-revoke", token: tokenId });
const revoked = await fetch(`${BASE}/api/g/mcp`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) });
check(revoked.status === 401, `after revoking, the next call is 401 (${revoked.status})`);

await browser.close();
console.log(failed ? `${failed} FAILED` : "ALL PASS");
process.exit(failed ? 1 : 0);
