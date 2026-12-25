// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import "server-only";
import { redirect } from "next/navigation";
import { NextResponse } from "next/server";
import { bearer, deviceFromRequest, type Device } from "@/lib/devices";
import { currentSession, type Owner } from "@/lib/owner";
import type { Scope } from "@/lib/scopes";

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

/** The owner in a browser has every scope; a device only those it was given (lib/scopes.ts). */
export const callerHas = (c: Caller, scope: Scope) => c.kind === "browser" || c.device.scopes.includes(scope);

/** 403 unless the caller has `scope`. */
export function requireScope(c: Caller, scope: Scope): NextResponse | null {
  return callerHas(c, scope) ? null : NextResponse.json({ error: `this device lacks the ${scope} scope`, scope }, { status: 403 });
}

/** The owner in a browser, or a paired device holding the `admin` scope ("Owner settings"). */
export async function requireAdmin(req: Request): Promise<Caller | NextResponse> {
  const c = await requireCaller(req);
  if (isResponse(c)) return c;
  return requireScope(c, "admin") ?? c;
}

/** Who made a change, for the audit log: the owner (in a browser) or `device:<id>`. */
export const actorOf = (c: Caller) => (c.kind === "browser" ? "owner" : `device:${c.device.id}`);

/** A paired device with `scope` (device-only routes). */
export function requireDeviceScope(req: Request, scope: Scope | null): Device | NextResponse {
  const d = deviceFromRequest(req);
  if (!d) return unauthorized();
  if (scope && !d.scopes.includes(scope)) return NextResponse.json({ error: `this device lacks the ${scope} scope`, scope }, { status: 403 });
  return d;
}
