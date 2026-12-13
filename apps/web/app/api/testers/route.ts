// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { readFileSync } from "node:fs";
import { NextResponse } from "next/server";
import { allowAttempt, clientIp, clientKey } from "@/lib/ratelimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BODY = 8 * 1024;
const json = (body: unknown, status: number) => NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });
const upstream = () => `${(process.env.ARI_API_INTERNAL?.trim() || "http://api:8082").replace(/\/+$/, "")}/internal/projects/aetheris/testers`;

function token(): string {
  const v = process.env.SITE_API_TOKEN?.trim();
  if (v) return v;
  const f = process.env.SITE_API_TOKEN_FILE?.trim();
  try {
    return f ? readFileSync(f, "utf8").trim() : "";
  } catch {
    return "";
  }
}

/**
 * POST /api/testers (the project site only): the closed-test sign-up on /test, forwarded unchanged
 * to the shared tester system of aricummings.com on the private network
 * (ARI_API_INTERNAL/internal/projects/aetheris/testers) with SITE_API_TOKEN and the visitor's
 * address. That system validates, rate-limits and mails; nothing is stored here.
 */
export async function POST(req: Request) {
  if (process.env.AETHERIS_SITE !== "true") return json({ error: "not found" }, 404);
  if (!allowAttempt(`testers:${clientKey(req)}`, 30, 10 * 60_000)) return json({ error: "Too many tries from here. Wait a few minutes and send it again.", code: "rate_limited" }, 429);
  const text = await req.text();
  if (text.length > MAX_BODY) return json({ error: "That is too much to send.", code: "too_large" }, 413);
  try {
    const parsed = JSON.parse(text);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new Error("shape");
  } catch {
    return json({ error: "Send the form as JSON.", code: "bad_request" }, 400);
  }
  const t = token();
  if (!t) return json({ error: "The sign-up service is not set up on this server.", code: "not_configured" }, 503);
  try {
    const res = await fetch(upstream(), {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${t}`, "x-client-ip": clientIp(req.headers) },
      body: text,
      signal: AbortSignal.timeout(5000),
      redirect: "manual",
      cache: "no-store",
    });
    return new Response(await res.text(), { status: res.status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
  } catch {
    return json({ error: "The sign-up service is not reachable right now.", code: "upstream" }, 502);
  }
}
