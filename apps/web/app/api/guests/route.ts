// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { NextResponse } from "next/server";
import { z } from "zod";
import { actorOf, isResponse, requireAdmin } from "@/lib/auth";
import { audit } from "@/lib/db";
import { requireFresh } from "@/lib/fresh";
import { adminState } from "@/lib/guest-admin";
import { createToken, getToken, GROUP_ID, pushGroup, pushGroupsOf, revokeToken, setGuestGroups, setTokenGroups } from "@/lib/groups";
import { createGuest, getGuest, issueInvite, reactivateGuest, renameGuest, revokeGuest, revokeInvites, suspendGuest } from "@/lib/guests";
import { publicUrl } from "@/lib/public-url";
import { clientKey } from "@/lib/ratelimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const id = z.number().int().positive();
const groups = z.array(z.string().regex(GROUP_ID)).max(50);
const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("create"), name: z.string().min(1).max(60), email: z.string().max(200).optional(), groups: groups.default([]) }),
  z.object({ action: z.literal("rename"), id, name: z.string().min(1).max(60) }),
  z.object({ action: z.literal("groups"), id, groups }),
  z.object({ action: z.literal("invite"), id }),
  z.object({ action: z.literal("revoke-invite"), id }),
  z.object({ action: z.literal("suspend"), id }),
  z.object({ action: z.literal("reactivate"), id }),
  z.object({ action: z.literal("revoke"), id }),
  z.object({ action: z.literal("token-create"), id, name: z.string().min(1).max(60), groups, ttlDays: z.number().positive().max(3650).nullable().optional() }),
  z.object({ action: z.literal("token-groups"), token: id, groups }),
  z.object({ action: z.literal("token-revoke"), token: id }),
]);

/** Owner admin for guests and their agent tokens (docs/groups.md). Invite links and tokens are shown once. */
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
  const log = (action: string, detail: string, actorGuest: number, group: string | null = null) => audit(action, detail, ip, { actor: actorOf(o), group: group ?? `guest:${actorGuest}` });
  if (["revoke", "token-create", "token-groups", "token-revoke"].includes(b.action)) {
    const denied = await requireFresh(req);
    if (denied) return denied;
  }
  const extra: Record<string, unknown> = {};
  if (b.action === "create") {
    const g = createGuest(b.name, b.email);
    let added: string[];
    try {
      ({ added } = setGuestGroups(g.id, b.groups));
    } catch (e) {
      revokeGuest(g.id);
      return NextResponse.json({ error: (e as Error).message }, { status: 409 });
    }
    log("guest.created", `${g.name} → ${added.join(", ") || "no groups"}`, g.id);
    const inv = issueInvite(g.id);
    extra.invite = { url: `${publicUrl(req)}/invite/${inv.token}`, expires_at: inv.expires_at };
    extra.id = g.id;
    log("guest.invite_created", g.name, g.id);
    await pushGroupsOf(g.id);
    return NextResponse.json({ ok: true, ...extra, state: await adminState() });
  }
  if (b.action === "token-groups" || b.action === "token-revoke") {
    const t = getToken(b.token);
    if (!t) return NextResponse.json({ error: "No such token." }, { status: 404 });
    if (b.action === "token-groups") {
      setTokenGroups(t.id, b.groups);
      log("guest.token_groups", `${t.name}: ${b.groups.join(", ")}`, t.guest_id);
    } else {
      revokeToken(t.id);
      log("guest.token_revoked", t.name, t.guest_id);
    }
    await pushGroupsOf(t.guest_id, t.groups);
    return NextResponse.json({ ok: true, state: await adminState() });
  }
  const g = getGuest(b.id);
  if (!g) return NextResponse.json({ error: "No such guest." }, { status: 404 });
  let touched: string[] = [];
  switch (b.action) {
    case "rename":
      renameGuest(g.id, b.name);
      log("guest.renamed", `${g.name} → ${b.name}`, g.id);
      break;
    case "groups": {
      let added: string[], removed: string[];
      try {
        ({ added, removed } = setGuestGroups(g.id, b.groups));
      } catch (e) {
        return NextResponse.json({ error: (e as Error).message }, { status: 409 });
      }
      touched = removed;
      for (const x of added) log("guest.group_added", g.name, g.id, x);
      for (const x of removed) log("guest.group_removed", g.name, g.id, x);
      break;
    }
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
    case "revoke": {
      const before = (await import("@/lib/groups")).guestGroupIds(g.id);
      revokeGuest(g.id);
      touched = before;
      log("guest.revoked", g.name, g.id);
      break;
    }
    case "token-create": {
      try {
        const { token, row } = createToken(g.id, b.name, b.groups, b.ttlDays ?? null);
        extra.token = token;
        log("guest.token_created", `${row.name}: ${row.groups.join(", ")}`, g.id);
      } catch (e) {
        return NextResponse.json({ error: (e as Error).message }, { status: 400 });
      }
      break;
    }
  }
  await pushGroupsOf(g.id, touched);
  await Promise.all(touched.map(pushGroup));
  return NextResponse.json({ ok: true, ...extra, state: await adminState() });
}
