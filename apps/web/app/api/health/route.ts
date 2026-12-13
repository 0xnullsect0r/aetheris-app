// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { NextResponse } from "next/server";
import { backendJson } from "@/lib/backend";
import { db } from "@/lib/db";
import { version } from "@/lib/public-url";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Liveness for the container healthcheck (the database opens); ?deep=1 also asks the backend. */
export async function GET(req: Request) {
  db();
  const deep = new URL(req.url).searchParams.get("deep") === "1";
  const backend = deep ? (await backendJson<{ name: string }>("info")) != null : undefined;
  return NextResponse.json({ ok: true, version: version(), ...(deep ? { backend } : {}) });
}
