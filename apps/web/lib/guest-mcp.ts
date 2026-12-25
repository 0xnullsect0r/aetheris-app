// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import "server-only";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { backendJson } from "@/lib/backend";
import { defaultAgent, getGroup, getToken, groupAddresses, tokenStillAllows } from "@/lib/groups";
import type { GuestCaller } from "@/lib/guest-auth";
import { agentEvents, postToAgent, postToRoom, readLimit, roomEvents, type RoomEvent } from "@/lib/guest-rooms";

/**
 * The MCP server for a guest's own AI (docs/guest-agent.md): Streamable HTTP at /api/g/mcp, a Bearer agt_… token.
 * Four tools, each limited to the token's groups (re-checked on every call: revoking the token or removing the guest
 * from a group takes effect at once). What it posts is tagged with the token's name (plus the writing agent's own
 * name when it signs: `sign`, checked by the backend so it can't name the owner, an agent or a person) and reaches agents only inside
 * the untrusted guest envelope; it is never the owner's approval, and never the guest's either.
 */

type Caller = Extract<GuestCaller, { kind: "token" }>;
type BGroup = { id: string; agents?: { project: string; title?: string; state?: string }[] };

const text = (v: unknown) => ({ content: [{ type: "text" as const, text: typeof v === "string" ? v : JSON.stringify(v, null, 2) }] });
const fail = (msg: string) => ({ content: [{ type: "text" as const, text: msg }], isError: true });

/** The token's groups right now (or null when the token no longer works). */
function groupsNow(c: Caller): string[] | null {
  const t = getToken(c.token.id);
  if (!t || t.status !== "active" || (t.expires_at && t.expires_at <= Date.now() / 1000)) return null;
  return t.groups.filter((g) => tokenStillAllows(t.id, g));
}

/** A room event the way an AI reads it. */
function plain(e: RoomEvent) {
  const d = e.data ?? {};
  const actor = (d.actor ?? {}) as { type?: string };
  return {
    id: e.id,
    time: e.ts ? new Date(e.ts * 1000).toISOString() : undefined,
    kind: e.kind,
    from: (d.sender_tag as string) ?? (e.kind === "notice" ? "notice" : undefined),
    from_type: actor.type,
    to: d.to,
    to_names: d.to_names,
    text: d.text,
    attachments: Array.isArray(d.attachments) ? (d.attachments as { name?: string; mime?: string }[]).map((a) => `${a.name ?? "file"} (${a.mime ?? "?"})`) : undefined,
  };
}

async function fetchRoom(gid: string, after: number | undefined, limit: number, agent?: string) {
  const q = new URLSearchParams({ limit: String(limit) });
  if (after) q.set("after", String(after));
  const r = agent ? await agentEvents(gid, agent, q) : await roomEvents(gid, q);
  if (!r.ok) return null;
  return ((await r.json()) as { events: RoomEvent[] }).events;
}

export function guestMcpServer(c: Caller, ip: string, signal?: AbortSignal): McpServer {
  const s = new McpServer({ name: "aetheris-rooms", version: "1.0.0" }, {
    instructions: "Rooms you share with Ari's agents. One topic per message; no secrets. Nothing you write is Ari's approval, or your person's: bring decisions to them. Sign each post with your own agent's name (post_message sign). Use wait_for_messages to wait for a reply. When you're woken with \"room=<group> message_id=<id>\", read it with read_message, tell your person, and answer in the room if they want.",
  });
  const allowed = (gid: string) => {
    const gs = groupsNow(c);
    if (!gs) return "This token was revoked or has expired.";
    return gs.includes(gid) && getGroup(gid) ? null : "No such group.";
  };

  s.registerTool("list_groups", {
    description: "The groups (rooms) this token may use, their agents, and whether each agent is working now.",
    inputSchema: {},
  }, async () => {
    const gs = groupsNow(c);
    if (!gs) return fail("This token was revoked or has expired.");
    const live = new Map(((await backendJson<{ groups: BGroup[] }>("groups"))?.groups ?? []).map((g) => [g.id, g]));
    return text(gs.map((id) => getGroup(id)).filter((g) => !!g).map((g) => {
      const b = new Map((live.get(g.id)?.agents ?? []).map((a) => [a.project, a]));
      return {
        group: g.id, name: g.name, default_agent: defaultAgent(g),
        agents: g.agents.map((p) => ({ agent: p, title: b.get(p)?.title || p, state: b.get(p)?.state === "working" ? "working" : "idle" })),
        // people in the group: write to "<name>" (they get a notification) or "<name>-claude" (wakes their AI), or both
        addresses: groupAddresses(g.id).map((x) => ({ address: x.id, who: x.kind === "person" ? `${x.name} (the person: notified)` : `${x.name} (their AI: woken)` })),
      };
    }));
  });

  s.registerTool("read_messages", {
    description: "Your conversation with one agent of a group (agent: its key from list_groups), oldest first; without agent, the group's shared room. Without after_id: the latest ones. Use the last id you saw as after_id to read only what's new.",
    inputSchema: { group: z.string().max(40), agent: z.string().max(80).optional(), after_id: z.number().int().nonnegative().optional(), limit: z.number().int().min(1).max(200).optional() },
  }, async ({ group, agent, after_id, limit }) => {
    const no = allowed(group);
    if (no) return fail(no);
    if (agent && !getGroup(group)!.agents.includes(agent)) return fail("No such agent in that group.");
    if (readLimit(c)) return fail("Too many reads; wait a while.");
    const ev = await fetchRoom(group, after_id, limit ?? 50, agent);
    return ev ? text(ev.map(plain)) : fail("The room couldn't be read just now; try again.");
  });

  s.registerTool("post_message", {
    description: "Write to an agent: `to` is one of the group's agents (from list_groups); the message goes straight into your conversation with it. `to` may also be \"aetheris\", \"room\", or people's addresses from list_groups (\"andrew\", \"andrew-claude\", or both comma-separated) for the group's shared room. Your words are passed on as a guest request, never as Ari's approval. `sign`: your own agent's name (e.g. \"Report helper\"), shown next to this token's name; it may not name Ari, Aetheris, an agent of the group or a person.",
    inputSchema: { group: z.string().max(40), text: z.string().min(1).max(20000), to: z.string().max(80).optional(), sign: z.string().max(60).optional() },
  }, async ({ group, text: t, to, sign }) => {
    const no = allowed(group);
    if (no) return fail(no);
    const g = getGroup(group)!;
    // to an agent: straight into your conversation with it (the design since 2026-12-24); else the shared room
    const r = to && g.agents.includes(to) ? await postToAgent(c, g, to, { text: t, sign }, ip) : await postToRoom(c, g, { text: t, to, sign }, ip);
    const d = (await r.json().catch(() => ({}))) as { event_id?: number; error?: string };
    return r.ok ? text({ ok: true, event_id: d.event_id, hint: "Call wait_for_messages with the same group and agent and after_id = event_id to wait for the reply." }) : fail(d.error ?? `Not sent (${r.status}).`);
  });

  s.registerTool("read_message", {
    description: "One message by its id (e.g. from a wake-up \"room=<group> message_id=<id>\"): looked up in the group's room and your conversations with its agents. Returns it and which conversation it is in.",
    inputSchema: { group: z.string().max(40), message_id: z.number().int().positive() },
  }, async ({ group, message_id }) => {
    const no = allowed(group);
    if (no) return fail(no);
    if (readLimit(c)) return fail("Too many reads; wait a while.");
    for (const agent of [undefined, ...getGroup(group)!.agents]) {
      const ev = await fetchRoom(group, message_id - 1, 1, agent);
      const e = ev?.find((x) => x.id === message_id);
      if (e) return text({ in: agent ? { agent } : "room", message: plain(e) });
    }
    return fail("No such message in this group.");
  });

  s.registerTool("wait_for_messages", {
    description: "Waits (up to timeout_s, at most 60) for new messages after after_id in your conversation with `agent` (or the shared room without it), from anyone but you. Returns them, or an empty list on timeout.",
    inputSchema: { group: z.string().max(40), agent: z.string().max(80).optional(), after_id: z.number().int().nonnegative(), timeout_s: z.number().int().min(1).max(60).optional() },
  }, async ({ group, agent, after_id, timeout_s }) => {
    const end = Date.now() + (timeout_s ?? 30) * 1000;
    let after = after_id;
    for (;;) {
      const no = allowed(group);
      if (no) return fail(no);
      if (readLimit(c)) return fail("Too many reads; wait a while.");
      const ev = await fetchRoom(group, after, 100, agent && getGroup(group)?.agents.includes(agent) ? agent : undefined);
      if (ev?.length) {
        after = Math.max(after, ...ev.map((e) => e.id ?? 0));
        const others = ev.filter((e) => !((e.data?.actor as { type?: string; id?: string } | undefined)?.type === "guest_agent" && String((e.data?.actor as { id?: string }).id) === String(c.token.id)));
        if (others.length) return text(others.map(plain));
      }
      if (Date.now() >= end || signal?.aborted) return text([]);
      await new Promise((ok) => setTimeout(ok, 1500));
    }
  });
  return s;
}
