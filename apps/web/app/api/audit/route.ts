// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { NextResponse } from "next/server";
import { isResponse, requireAdmin } from "@/lib/auth";
import { auditRows, toCsv } from "@/lib/audit-log";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The audit log for the owner (or a device with `admin`): ?guest=<id>&group=<gid>&before=<ts>&limit=&format=csv. */
export async function GET(req: Request) {
  const o = await requireAdmin(req);
  if (isResponse(o)) return o;
  const q = new URL(req.url).searchParams;
  const num = (k: string) => (/^\d{1,12}$/.test(q.get(k) ?? "") ? Number(q.get(k)) : null);
  const group = /^[a-z0-9][a-z0-9-]{0,39}$/.test(q.get("group") ?? "") ? q.get("group") : null;
  const csv = q.get("format") === "csv";
  const rows = await auditRows({ guest: num("guest"), group, before: num("before"), limit: num("limit") ?? (csv ? 5000 : 200) });
  if (csv) return new Response(toCsv(rows), { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="aetheris-audit-${new Date().toISOString().slice(0, 10)}.csv"`, "cache-control": "no-store" } });
  return NextResponse.json({ rows }, { headers: { "cache-control": "no-store" } });
}
