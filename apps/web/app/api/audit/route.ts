// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { NextResponse } from "next/server";
import { isResponse, requireAdmin } from "@/lib/auth";
import { auditRows, toCsv } from "@/lib/audit-log";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The audit log for the owner (or a device with `admin`): ?guest=<id>&agent=<project>&before=<ts>&limit=&format=csv (`group`: the old name of `agent`). */
export async function GET(req: Request) {
  const o = await requireAdmin(req);
  if (isResponse(o)) return o;
  const q = new URL(req.url).searchParams;
  const num = (k: string) => (/^\d{1,12}$/.test(q.get(k) ?? "") ? Number(q.get(k)) : null);
  const about = q.get("agent") ?? q.get("group") ?? "";
  const group = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.test(about) ? about : null;
  const csv = q.get("format") === "csv";
  const rows = await auditRows({ guest: num("guest"), group, before: num("before"), limit: num("limit") ?? (csv ? 5000 : 200) });
  if (csv) return new Response(toCsv(rows), { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="aetheris-audit-${new Date().toISOString().slice(0, 10)}.csv"`, "cache-control": "no-store" } });
  return NextResponse.json({ rows }, { headers: { "cache-control": "no-store" } });
}
