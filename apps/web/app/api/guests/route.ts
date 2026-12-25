// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { NextResponse } from "next/server";
import { z } from "zod";
import { actorOf, isResponse, requireAdmin } from "@/lib/auth";
import { audit } from "@/lib/db";
import { requireFresh } from "@/lib/fresh";
import { ACTIONS, addressSlugs, createToken, getToken, isGranted, MODES, PROJECT_KEY, pushAllGuests, pushGuest, pushWithAddresses, revokeToken, setAgentRules, setFullHistory, setGuestAgents, setGuestRules, setPermission, setTokenAgents, SUBJECT, tidyTokenName, tokenNameError } from "@/lib/grants";
import { adminState, knownProjects } from "@/lib/guest-admin";
import { createGuest, getGuest, issueInvite, reactivateGuest, renameGuest, revokeGuest, revokeInvites, suspendGuest } from "@/lib/guests";
import { publicUrl } from "@/lib/public-url";
import { clientKey } from "@/lib/ratelimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const id = z.number().int().positive();
const project = z.string().regex(PROJECT_KEY);
const projects = z.array(z.string().max(80)).max(100);
const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("create"), name: z.string().min(1).max(60), email: z.string().max(200).optional(), agents: projects.default([]) }),
  z.object({ action: z.literal("rename"), id, name: z.string().min(1).max(60) }),
  z.object({ action: z.literal("agents"), id, projects }),
  z.object({ action: z.literal("agent-rules"), id, project, rules: z.string().max(8000) }),
  z.object({ action: z.literal("history"), id, project, full: z.boolean() }),
  z.object({ action: z.literal("rules"), id, rules: z.string().max(8000) }),
  z.object({ action: z.literal("permission"), id, subject: z.string().regex(SUBJECT), perm: z.enum(ACTIONS), mode: z.enum(MODES).nullable() }),
  z.object({ action: z.literal("invite"), id }),
  z.object({ action: z.literal("revoke-invite"), id }),
  z.object({ action: z.literal("suspend"), id }),
  z.object({ action: z.literal("reactivate"), id }),
  z.object({ action: z.literal("revoke"), id }),
  z.object({ action: z.literal("token-create"), id, name: z.string().min(1).max(60), agents: projects.nullable().default(null), ttlDays: z.number().positive().max(3650).nullable().optional() }),
  z.object({ action: z.literal("token-agents"), token: id, agents: projects.nullable() }),
  z.object({ action: z.literal("token-revoke"), token: id }),
  z.object({ action: z.literal("sync"), id: id.optional() }),
]);
/** Changes that widen or narrow what a guest (or their AI) may do: a fresh passkey/password confirmation first. */
const FRESH = new Set(["agent-rules", "history", "rules", "permission", "revoke", "token-create", "token-agents", "token-revoke"]);

/**
 * Owner admin for guests (docs/guests.md): each guest's granted agents, rules, history, permissions and their AI's
 * tokens. Every change is pushed to the orchestrator as the guest's snapshot. Invite links and tokens are shown once.
 */
export async function GET(req: Request) {
  const o = await requireAdmin(req);
  if (isResponse(o)) return o;
  return NextResponse.json(await adminState(), { headers: { "cache-control": "no-store" } });
}

export async function POST(req: Request) {
  const o = await requireAdmin(req);
  if (isResponse(o)) return o;
  const p = Body.safeParse(await req.json().catch(() => null));
  if (!p.success) return NextResponse.json({ error: p.error.issues[0]?.message ?? "Bad request." }, { status: 400 });
  const b = p.data;
  const ip = clientKey(req);
  const log = (action: string, detail: string, guestId: number) => audit(action, detail, ip, { actor: actorOf(o), group: `guest:${guestId}` });
  if (FRESH.has(b.action)) {
    const denied = await requireFresh(req);
    if (denied) return denied;
  }
  const extra: Record<string, unknown> = {};
  if (b.action === "sync") {
    const ok = b.id ? await pushGuest(b.id) : await pushAllGuests();
    return NextResponse.json({ ok, synced: ok, state: await adminState() });
  }
  const before = addressSlugs();   // a new, renamed or revoked guest can move others' addresses (pushWithAddresses)
  if (b.action === "create") {
    const g = createGuest(b.name, b.email);
    const { added } = setGuestAgents(g.id, b.agents);
    log("guest.created", `${g.name} → ${added.join(", ") || "no agents"}`, g.id);
    const inv = issueInvite(g.id);
    extra.invite = { url: `${publicUrl(req)}/invite/${inv.token}`, expires_at: inv.expires_at };
    extra.id = g.id;
    log("guest.invite_created", g.name, g.id);
    const synced = await pushWithAddresses(g.id, before);
    return NextResponse.json({ ok: true, synced, ...extra, state: await adminState() });
  }
  if (b.action === "token-agents" || b.action === "token-revoke") {
    const t = getToken(b.token);
    if (!t) return NextResponse.json({ error: "No such token." }, { status: 404 });
    if (b.action === "token-agents") {
      setTokenAgents(t.id, b.agents);
      log("guest.token_agents", `${t.name}: ${b.agents?.join(", ") ?? "all"}`, t.guest_id);
    } else {
      revokeToken(t.id);
      log("guest.token_revoked", t.name, t.guest_id);
    }
    const synced = await pushGuest(t.guest_id);
    return NextResponse.json({ ok: true, synced, state: await adminState() });
  }
  const g = getGuest(b.id);
  if (!g) return NextResponse.json({ error: "No such guest." }, { status: 404 });
  if ((b.action === "agent-rules" || b.action === "history") && !isGranted(g.id, b.project)) return NextResponse.json({ error: "Not one of the guest's agents." }, { status: 404 });
  switch (b.action) {
    case "rename":
      renameGuest(g.id, b.name);
      log("guest.renamed", `${g.name} → ${b.name}`, g.id);
      break;
    case "agents": {
      const { added, removed } = setGuestAgents(g.id, b.projects);
      for (const x of added) audit("guest.agent_added", `${g.name}: ${x}`, ip, { actor: actorOf(o), group: `guest:${g.id}` });
      for (const x of removed) audit("guest.agent_removed", `${g.name}: ${x}`, ip, { actor: actorOf(o), group: `guest:${g.id}` });
      break;
    }
    case "agent-rules":
      setAgentRules(g.id, b.project, b.rules);
      log("guest.agent_rules", `${b.project}: ${b.rules.length} characters`, g.id);
      break;
    case "history":
      setFullHistory(g.id, b.project, b.full);
      log("guest.history", `${b.project}: ${b.full ? "whole conversation" : "own exchanges"}`, g.id);
      break;
    case "rules":
      setGuestRules(g.id, b.rules);
      log("guest.rules", `${b.rules.length} characters`, g.id);
      break;
    case "permission":
      setPermission(g.id, b.subject, b.perm, b.mode);
      log("guest.permission", `${b.subject} ${b.perm}=${b.mode ?? "inherit"}`, g.id);
      break;
    case "invite": {
      const inv = issueInvite(g.id);
      extra.invite = { url: `${publicUrl(req)}/invite/${inv.token}`, expires_at: inv.expires_at };
      log("guest.invite_created", g.name, g.id);
      break;
    }
    case "revoke-invite":
      revokeInvites(g.id);
      log("guest.invite_revoked", g.name, g.id);
      break;
    case "suspend":
      suspendGuest(g.id);
      log("guest.suspended", g.name, g.id);
      break;
    case "reactivate":
      reactivateGuest(g.id);
      log("guest.reactivated", g.name, g.id);
      break;
    case "revoke":
      revokeGuest(g.id);
      log("guest.revoked", g.name, g.id);
      break;
    case "token-create": {
      try {
        // the name is shown as the sender of its posts: it may not pass for the owner, an agent or someone else (422)
        const name = tidyTokenName(b.name);
        const bad = tokenNameError(g.id, name, await knownProjects().catch(() => []));
        if (bad) return NextResponse.json({ error: bad }, { status: 422 });
        const { token, row } = createToken(g.id, name, b.agents, b.ttlDays ?? null);
        extra.token = token;
        log("guest.token_created", `${row.name}: ${row.agents?.join(", ") ?? "all agents"}`, g.id);
      } catch (e) {
        return NextResponse.json({ error: (e as Error).message }, { status: 400 });
      }
      break;
    }
  }
  const synced = await pushWithAddresses(g.id, before);
  return NextResponse.json({ ok: true, synced, ...extra, state: await adminState() });
}
