// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { timingSafeEqual, createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { completeLogin, SLOW } from "@/lib/auth-flow";
import { audit } from "@/lib/db";
import { createOwner, needsSetup } from "@/lib/owner";
import { passwordProblem } from "@/lib/passwords";
import { allowAttempt, clientKey } from "@/lib/ratelimit";

export const runtime = "nodejs";

const Body = z.object({ name: z.string().trim().min(1).max(60), password: z.string().min(1).max(1024), token: z.string().max(200).optional() });
const h = (s: string) => createHash("sha256").update(s).digest();

/**
 * First run: makes the owner and signs them in. Only while there is no owner. With SETUP_TOKEN
 * set, the token is required too (an instance that is already reachable from the internet).
 */
export async function POST(req: Request) {
  const ip = clientKey(req);
  if (!allowAttempt(`setup:${ip}`, 10)) return NextResponse.json({ error: SLOW }, { status: 429 });
  if (!needsSetup()) return NextResponse.json({ error: "This instance is already set up. Sign in instead." }, { status: 409 });
  const p = Body.safeParse(await req.json().catch(() => null));
  if (!p.success) return NextResponse.json({ error: "Enter your name and a password." }, { status: 400 });
  const want = process.env.SETUP_TOKEN?.trim();
  if (want && !(p.data.token && timingSafeEqual(h(want), h(p.data.token.trim())))) return NextResponse.json({ error: "The setup token is wrong.", token: true }, { status: 403 });
  const problem = passwordProblem(p.data.password);
  if (problem) return NextResponse.json({ error: problem }, { status: 400 });
  if (!(await createOwner(p.data.name, p.data.password))) return NextResponse.json({ error: "This instance is already set up." }, { status: 409 });
  audit("auth.setup", p.data.name, ip);
  return completeLogin("setup", ip);
}

export async function GET() {
  return NextResponse.json({ setup: needsSetup(), token: !!process.env.SETUP_TOKEN?.trim() });
}
