// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { NextResponse } from "next/server";
import { z } from "zod";
import { isResponse, requireOwner } from "@/lib/auth";
import { freshConfirm, freshOptions } from "@/lib/fresh";
import { clientKey } from "@/lib/ratelimit";

export const runtime = "nodejs";

const Body = z.discriminatedUnion("step", [
  z.object({ step: z.literal("options") }),
  z.object({ step: z.literal("confirm"), response: z.record(z.string(), z.unknown()).optional(), password: z.string().max(1024).optional(), code: z.string().max(40).optional() }),
]);

/** Re-authentication for sensitive guest admin (lib/fresh.ts): options, then confirm. */
export async function POST(req: Request) {
  const o = await requireOwner();
  if (isResponse(o)) return o;
  const p = Body.safeParse(await req.json().catch(() => null));
  if (!p.success) return NextResponse.json({ error: "Bad request." }, { status: 400 });
  return p.data.step === "options" ? freshOptions(req) : freshConfirm(req, p.data, clientKey(req));
}
