// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import "server-only";
import { redirect } from "next/navigation";
import { NextResponse } from "next/server";
import { bearer, deviceFromRequest, type Device } from "@/lib/devices";
import { currentSession, type Owner } from "@/lib/owner";

/** Who is calling: the owner in a browser, or one of the owner's paired devices. */
export type Caller = { kind: "browser"; owner: Owner } | { kind: "device"; device: Device };

export const unauthorized = () => NextResponse.json({ error: "unauthorized" }, { status: 401 });
export const jsonError = (error: string, status = 400) => NextResponse.json({ error }, { status });

/** For route handlers that browsers and phones both use. A Bearer token, if sent, must be a device's. */
export async function requireCaller(req: Request): Promise<Caller | NextResponse> {
  if (bearer(req)) {
    const d = deviceFromRequest(req);
    return d ? { kind: "device", device: d } : unauthorized();
  }
  const s = await currentSession();
  return s ? { kind: "browser", owner: s.owner } : unauthorized();
}

/** For browser-only route handlers (account, devices). */
export async function requireOwner(): Promise<Owner | NextResponse> {
  return (await currentSession())?.owner ?? unauthorized();
}

/** For pages: the owner, else to /login (or /setup on a new instance). */
export async function pageOwner(): Promise<Owner> {
  const s = await currentSession();
  if (!s) redirect("/login");
  return s.owner;
}

export const isResponse = (v: unknown): v is NextResponse => v instanceof NextResponse;
