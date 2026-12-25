// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import "server-only";
import { NextResponse } from "next/server";
import { bearer } from "@/lib/devices";
import { guestAgents, tokenFromRequest, type GuestToken } from "@/lib/grants";
import { currentGuest, type Guest, type GuestSession } from "@/lib/guests";

/**
 * Who calls a guest route (/api/g/*): a signed-in guest (their cookie) or a guest's AI agent (`Bearer agt_…`).
 * Nothing else: an owner's cookie or a device token is not a guest, and gets 401 here (owners use /api/a/*).
 * `agents` is what this caller may use (the guest's grants; a token's may be fewer); any other agent is answered 404,
 * so nothing leaks.
 */
export type GuestCaller =
  | { kind: "guest"; guest: Guest; session: GuestSession; agents: string[] }
  | { kind: "token"; guest: Guest; token: GuestToken; agents: string[] };

export const unauthorized = () => NextResponse.json({ error: "unauthorized" }, { status: 401 });
export const notFound = () => NextResponse.json({ error: "not found" }, { status: 404 });

export async function guestCaller(req: Request, opts: { tokens?: boolean } = { tokens: true }): Promise<GuestCaller | NextResponse> {
  if (bearer(req)) {
    if (!opts.tokens) return unauthorized();
    const t = tokenFromRequest(req);
    return t ? { kind: "token", guest: t.guest, token: t.token, agents: t.agents } : unauthorized();
  }
  const s = await currentGuest(req);
  return s ? { kind: "guest", guest: s.guest, session: s, agents: guestAgents(s.guest.id) } : unauthorized();
}

/** The agent (project key) if the caller may use it, else null (answer 404). */
export function callerAgent(c: GuestCaller, agent: string): string | null {
  return c.agents.includes(agent) ? agent : null;
}

/**
 * The actor the orchestrator is told about (X-Aetheris-Actor, base64url JSON). `sign`: for an agent token, the writing
 * agent's own name (one token is often shared by several AI sessions). The orchestrator checks it (it may not name the
 * owner, the assistant, an agent, a person or another token) and shows it next to the token's name, never instead of
 * it. A person (cookie) can't sign: ignored.
 */
export function actorOf(c: GuestCaller, sign?: string): Record<string, string> {
  if (c.kind === "guest") return { type: "guest", id: String(c.guest.id), name: c.guest.name };
  const s = sign?.replace(/\s+/g, " ").trim();
  return { type: "guest_agent", id: String(c.token.id), name: c.token.name, guest_id: String(c.guest.id), ...(s ? { sign: s } : {}) };
}

export const actorHeader = (a: Record<string, string>) => Buffer.from(JSON.stringify(a)).toString("base64url");

export const isGuestResponse = (v: unknown): v is NextResponse => v instanceof NextResponse;
