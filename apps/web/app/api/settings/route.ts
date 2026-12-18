// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { NextResponse } from "next/server";
import { isResponse, requireCaller, requireScope } from "@/lib/auth";
import { getSettings, setSettings } from "@/lib/db";

export const runtime = "nodejs";

export async function GET(req: Request) {
  const c = await requireCaller(req);
  if (isResponse(c)) return c;
  const denied = requireScope(c, "status");
  if (denied) return denied;
  return NextResponse.json(getSettings());
}

export async function PUT(req: Request) {
  const c = await requireCaller(req);
  if (isResponse(c)) return c;
  const denied = requireScope(c, "chat");
  if (denied) return denied;
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object") return NextResponse.json({ error: "Bad request." }, { status: 400 });
  return NextResponse.json(setSettings(body as Record<string, unknown>));
}
