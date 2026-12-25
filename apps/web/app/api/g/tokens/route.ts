// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { NextResponse } from "next/server";
import { z } from "zod";
import { audit } from "@/lib/db";
import { createOwnToken, getToken, listTokens, pushGuest, revokeToken, rotateToken, tidyTokenName, tokenNameError, type GuestToken } from "@/lib/grants";
import { knownProjects } from "@/lib/guest-admin";
import { guestCaller, isGuestResponse } from "@/lib/guest-auth";
import { publicUrl } from "@/lib/public-url";
import { allowAttempt, clientKey } from "@/lib/ratelimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * A guest's own Claude (MCP) tokens (docs/guest-agent.md; Ari, 2026-12-24): the guest creates, rotates and revokes
 * them from Settings. Signed-in guests only (an agent token can't make tokens). A new token is shown once, with the
 * command that adds the MCP server. Same policy as any agent token: the guest's agents, untrusted, never an approval.
 * Every action is audited; the owner's Guests page lists and can revoke them.
 */
const MAX_ACTIVE = 3;
const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("create"), name: z.string().max(60).optional() }),
  z.object({ action: z.literal("rotate"), id: z.number().int().positive() }),
  z.object({ action: z.literal("revoke"), id: z.number().int().positive() }),
]);

const shown = (t: GuestToken) => ({ id: t.id, name: t.name, status: t.status, created_at: t.created_at, last_used: t.last_used, expires_at: t.expires_at });
const mcpUrl = (req: Request) => `${publicUrl(req)}/api/g/mcp`;
const command = (req: Request, token: string) => `claude mcp add --transport http aetheris ${mcpUrl(req)} --header "Authorization: Bearer ${token}"`;

export async function GET(req: Request) {
  const c = await guestCaller(req, { tokens: false });
  if (isGuestResponse(c)) return c;
  return NextResponse.json({ tokens: listTokens(c.guest.id).map(shown), mcp: mcpUrl(req) }, { headers: { "cache-control": "no-store" } });
}

export async function POST(req: Request) {
  const c = await guestCaller(req, { tokens: false });
  if (isGuestResponse(c)) return c;
  const p = Body.safeParse(await req.json().catch(() => null));
  if (!p.success) return NextResponse.json({ error: "Bad request." }, { status: 400 });
  const ip = clientKey(req);
  const g = c.guest;
  const log = (action: string, detail: string) => audit(action, detail, ip, { actor: `guest:${g.id}`, group: `guest:${g.id}` });
  const b = p.data;
  if (b.action !== "revoke" && !allowAttempt(`gtok:${g.id}`, 10, 86_400_000)) return NextResponse.json({ error: "Too many new tokens today. Try again tomorrow." }, { status: 429 });
  try {
    if (b.action === "create") {
      if (listTokens(g.id).filter((t) => t.status === "active").length >= MAX_ACTIVE) return NextResponse.json({ error: `You have ${MAX_ACTIVE} active tokens. Revoke one first.` }, { status: 409 });
      // the name is shown as the sender of its posts: it may not pass for the owner, an agent or someone else (422)
      const known = await knownProjects().catch(() => []);
      const given = tidyTokenName(b.name ?? "");
      const name = given || [`${g.name}'s Claude`, "Claude"].find((n) => !tokenNameError(g.id, n, known)) || "";
      const bad = tokenNameError(g.id, name, known);
      if (bad) return NextResponse.json({ error: bad }, { status: 422 });
      const { token, row } = createOwnToken(g.id, name);
      log("guest.token_created_self", `${row.name} (token ${row.id}): ${row.agents?.join(", ") ?? "all agents"}`);
      await pushGuest(g.id);
      return NextResponse.json({ ok: true, token, command: command(req, token), row: shown(row), tokens: listTokens(g.id).map(shown) });
    }
    const t = getToken(b.id);
    if (!t || t.guest_id !== g.id) return NextResponse.json({ error: "not found" }, { status: 404 });
    if (b.action === "rotate") {
      // a name from before names were checked is checked again: such a token can only be revoked and made anew
      const bad = tokenNameError(g.id, t.name, await knownProjects().catch(() => []), t.id);
      if (bad) return NextResponse.json({ error: `${bad} Revoke this token and create one with another name.` }, { status: 422 });
      const { token, row } = rotateToken(t.id);
      log("guest.token_rotated_self", `${t.name}: token ${t.id} → ${row.id}`);
      await pushGuest(g.id);
      return NextResponse.json({ ok: true, token, command: command(req, token), row: shown(row), tokens: listTokens(g.id).map(shown) });
    }
    revokeToken(t.id);
    log("guest.token_revoked_self", `${t.name} (token ${t.id})`);
    await pushGuest(g.id);
    return NextResponse.json({ ok: true, tokens: listTokens(g.id).map(shown) });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }
}
