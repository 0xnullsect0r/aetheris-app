// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { NextResponse } from "next/server";
import { sessionCookie } from "@/lib/jwt";
import { revokeCurrent } from "@/lib/owner";

export const runtime = "nodejs";

export async function POST() {
  await revokeCurrent();
  const res = NextResponse.json({ ok: true });
  res.cookies.set(sessionCookie("", 0));
  return res;
}
