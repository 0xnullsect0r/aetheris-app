// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import "server-only";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { agentAddresses, guestAddresses, tokenAgentsNow } from "@/lib/grants";
import { agentEvents, guestThreadsFromBackend, isRoomTarget, messageById, postToAgent, readLimit, roomsRemoved, toList, type GuestApiEvent } from "@/lib/guest-api";
import type { GuestCaller } from "@/lib/guest-auth";

/**
 * The MCP server for a guest's own AI (docs/guest-agent.md): Streamable HTTP at /api/g/mcp, a Bearer agt_… token.
 * Five tools over the agents the token may use (re-checked on every call: revoking the token or a grant takes effect
 * at once); each agent is talked to in its own thread. The tool names are the ones from the rooms era (guests' AIs
 * already use them); `group` arguments are still accepted and ignored, and an old room or "room"/"aetheris" target gets
 * a plain "Rooms were removed" error listing the token's agents. What it posts is tagged with the token's name
 * (plus the writing agent's own name when it signs: `sign`, checked by the orchestrator so it can't name the owner,
 * an agent or a person) and reaches agents only inside the untrusted guest envelope; it is never the owner's approval,
 * and never the guest's either.
 */

type Caller = Extract<GuestCaller, { kind: "token" }>;

const text = (v: unknown) => ({ content: [{ type: "text" as const, text: typeof v === "string" ? v : JSON.stringify(v, null, 2) }] });
const fail = (msg: string) => ({ content: [{ type: "text" as const, text: msg }], isError: true });
/** Old clients still send a room/group id: accepted, not used. */
const legacyGroup = z.string().max(40).optional().describe("Not used any more (there are no rooms); ignored.");

/** An event the way an AI reads it. */
function plain(e: GuestApiEvent) {
  const d = e.data ?? {};
  const actor = (d.actor ?? {}) as { type?: string };
  return {
    id: e.id,
    time: e.ts ? new Date(e.ts * 1000).toISOString() : undefined,
    agent: e.agent,
    kind: e.kind,
    from: (d.sender_tag as string) ?? (e.kind === "notice" ? "notice" : undefined),
    from_type: actor.type,
    to: d.to,
    to_names: d.to_names,
    text: d.text,
    attachments: Array.isArray(d.attachments) ? (d.attachments as { name?: string; mime?: string }[]).map((a) => `${a.name ?? "file"} (${a.mime ?? "?"})`) : undefined,
  };
}

export function guestMcpServer(c: Caller, ip: string, signal?: AbortSignal): McpServer {
  const s = new McpServer({ name: "aetheris-rooms", version: "2.0.0" }, {
    instructions: "The owner's project agents you may talk to, each in its own thread (list_threads lists them). One topic per message; no secrets. Nothing you write is the owner's approval, or your person's: bring decisions to them. Sign each post with your own agent's name (post_message sign). After posting, use wait_for_messages with the same agent to wait for the reply. There are no rooms: post_message takes the agent (and `to` only for people's addresses). When you're woken with \"agent=<agent> message_id=<id>\", read it with read_message, tell your person, and answer that agent (post_message agent) if they want.",
  });
  /** The token's agents now (with the caller's view updated), or why not. */
  const now = (): string[] | string => {
    const a = tokenAgentsNow(c.token.id);
    if (!a) return "This token was revoked or has expired.";
    c.agents = a;
    return a;
  };
  /** The agent a call is about: the one named, or the only one; else why not. */
  const pick = (agent: string | undefined): string | { error: string } => {
    const a = now();
    if (typeof a === "string") return { error: a };
    if (agent) return a.includes(agent) ? agent : { error: roomsRemoved(a) };
    if (a.length === 1) return a[0];
    return { error: `Say which agent (agent). Yours: ${a.join(", ") || "none"}.` };
  };

  // `list_threads` since rooms went away; `list_groups` stays for AIs set up before (2026-12-25)
  for (const name of ["list_threads", "list_groups"]) s.registerTool(name, {
    description: "The agents this token may talk to (the owner's project agents): each agent's key, title, whether it is working now and whether you see its whole conversation or only your own exchanges, plus your person's addresses.",
    inputSchema: {},
  }, async () => {
    const a = now();
    if (typeof a === "string") return fail(a);
    const b = await guestThreadsFromBackend(c);
    const by = new Map(b.threads.map((t) => [t.agent, t]));
    return text({
      agents: a.map((p) => ({ agent: p, title: by.get(p)?.title || p, state: by.get(p)?.state === "working" ? "working" : "idle", history: by.get(p)?.history ?? "own" })),
      // an agent pings these in its own thread: "<name>" notifies the person, "<name>-claude" wakes you
      addresses: guestAddresses(c.guest).map((x) => ({ address: x.id, who: x.kind === "person" ? `${x.name} (the person: notified)` : `${x.name} (you, their AI: woken)` })),
      ...(b.status === "ok" ? {} : { note: b.status === "pending" ? "The orchestrator is being updated; titles and states are unavailable for now." : "The orchestrator can't be reached right now." }),
    });
  });

  s.registerTool("read_messages", {
    description: "Messages in one agent's thread (agent: its key from list_threads), as you may see them, oldest first. Without after_id: the latest ones. Use the last id you saw as after_id to read only what's new, or the first one as before_id to page back.",
    inputSchema: { agent: z.string().max(80).optional(), after_id: z.number().int().nonnegative().optional(), before_id: z.number().int().positive().optional(), limit: z.number().int().min(1).max(200).optional(), group: legacyGroup },
  }, async ({ agent, after_id, before_id, limit }) => {
    const p = pick(agent);
    if (typeof p !== "string") return fail(p.error);
    if (readLimit(c)) return fail("Too many reads; wait a while.");
    const ev = await fetchThread(p, after_id, limit ?? 50, before_id);
    return ev ? text(ev.map(plain)) : fail("That thread couldn't be read just now; try again.");
  });

  s.registerTool("post_message", {
    description: "Write to one of the owner's agents (`agent`: its key from list_threads); the message goes into that agent's own thread, and its reply comes back there. Your words are passed on as a guest request, never as the owner's approval. `to` (optional): people's addresses in that thread (e.g. \"sam\" or \"sam, sam-claude\", from list_threads) for a note to them only, not the agent. `sign`: your own agent's name (e.g. \"Report helper\"), shown next to this token's name; it may not name the owner, Aetheris, one of the owner's agents or a person.",
    inputSchema: {
      agent: z.string().max(80).optional(),
      text: z.string().min(1).max(20000),
      to: z.union([z.string().max(300), z.array(z.string().max(80)).max(20)]).optional(),
      sign: z.string().max(60).optional(),
      group: legacyGroup,
    },
  }, async ({ agent, to, text: t, sign }) => {
    const a = now();
    if (typeof a === "string") return fail(a);
    let names = toList(to);
    if (names.some(isRoomTarget)) return fail(roomsRemoved(a));
    // the old form: `to` named the agent
    if (!agent && names.length === 1 && a.includes(names[0])) [agent, names] = [names[0], []];
    if (!agent && names.length && a.length > 1) return fail(`${roomsRemoved(a)} Name the agent in \`agent\`; \`to\` is only for people's addresses.`);
    const p = pick(agent);
    if (typeof p !== "string") return fail(p.error);
    // `to` names people in that thread only (never another agent: that would be a way around the token's agents)
    const people = agentAddresses(p);
    const unknown = names.filter((n) => !people.includes(n.toLowerCase()));
    if (unknown.length) return fail(`Not an address in ${p}'s thread: ${unknown.join(", ")}. ${people.length ? `Addresses there: ${people.join(", ")}.` : ""} ${roomsRemoved(a)}`.replace(/\s+/g, " ").trim());
    const r = await postToAgent(c, p, { text: t, sign, ...(names.length ? { to: names } : {}) }, ip);
    const d = (await r.json().catch(() => ({}))) as { event_id?: number; error?: string };
    if (r.ok) return text({ ok: true, agent: p, ...(names.length ? { to: names } : {}), event_id: d.event_id, hint: "Call wait_for_messages with the same agent and after_id = event_id to wait for the reply." });
    const why = d.error ?? `Not sent (${r.status}).`;
    return fail(r.status === 422 && /^to: unknown/.test(why) ? `${why} ${roomsRemoved(a)}` : why);
  });

  s.registerTool("read_message", {
    description: "One message by its id (e.g. from a wake-up \"agent=<agent> message_id=<id>\"), in any of your agents' threads. Returns it and which agent's thread it is in.",
    inputSchema: { message_id: z.number().int().positive(), agent: z.string().max(80).optional(), group: legacyGroup },
  }, async ({ message_id }) => {
    const a = now();
    if (typeof a === "string") return fail(a);
    if (readLimit(c)) return fail("Too many reads; wait a while.");
    const m = await messageById(c, message_id);
    return m ? text({ agent: m.agent, message: plain(m.event) }) : fail("No such message in your agents' threads.");
  });

  s.registerTool("wait_for_messages", {
    description: "Waits (up to timeout_s, at most 60) for new messages after after_id in one agent's thread, from anyone but you and your person. Returns them, or an empty list on timeout.",
    inputSchema: { agent: z.string().max(80).optional(), after_id: z.number().int().nonnegative(), timeout_s: z.number().int().min(1).max(60).optional(), group: legacyGroup },
  }, async ({ agent, after_id, timeout_s }) => {
    const end = Date.now() + (timeout_s ?? 30) * 1000;
    let after = after_id;
    // one read per call, not per poll: a long wait mustn't use up (and lock) the token's hourly reads
    if (readLimit(c)) return fail("Too many reads; wait a while.");
    for (;;) {
      const p = pick(agent);
      if (typeof p !== "string") return fail(p.error);
      const ev = await fetchThread(p, after, 100);
      if (ev?.length) {
        after = Math.max(after, ...ev.map((e) => e.id ?? 0));
        // not the person's own posts or this guest's tokens' (the orchestrator's `mine`), nor this token's
        const others = ev.filter((e) => !e.data?.mine && !((e.data?.actor as { type?: string; id?: string } | undefined)?.type === "guest_agent" && String((e.data?.actor as { id?: string }).id) === String(c.token.id)));
        if (others.length) return text(others.map(plain));
      }
      if (Date.now() >= end || signal?.aborted) return text([]);
      await new Promise((ok) => setTimeout(ok, 1500));
    }
  });

  async function fetchThread(agent: string, after: number | undefined, limit: number, before?: number) {
    const q = new URLSearchParams({ limit: String(limit) });
    if (after) q.set("after", String(after));
    if (before) q.set("before", String(before));
    const r = await agentEvents(c, agent, q);
    if (!r.ok) return null;
    // messages moved from the old rooms carry new ids with their original times: order by time (stable for ties)
    return ((await r.json()) as { events: GuestApiEvent[] }).events.slice().sort((x, y) => (x.ts ?? 0) - (y.ts ?? 0));
  }
  return s;
}
