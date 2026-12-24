// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { NextResponse } from "next/server";
import { MAX_UPLOAD } from "@/lib/backend";
import { audit } from "@/lib/db";
import { callerGroup, guestCaller, isGuestResponse, notFound } from "@/lib/guest-auth";
import { actorId, limits, upload } from "@/lib/guest-rooms";
import { allowAttempt, clientKey } from "@/lib/ratelimit";

export const runtime = "nodejs";

const TYPES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif", "application/pdf", "text/plain", "text/markdown", "text/csv", "application/json"]);

/** A guest uploads an image or document for a room (?group=<gid>): 10 MB each, 20 a day. Returns the attachment. */
export async function POST(req: Request) {
  const c = await guestCaller(req);
  if (isGuestResponse(c)) return c;
  const gid = new URL(req.url).searchParams.get("group") ?? "";
  if (!callerGroup(c, gid)) return notFound();
  const type = (req.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  if (!TYPES.has(type)) return NextResponse.json({ error: "Images (PNG, JPEG, WebP, GIF), PDF or text only." }, { status: 415 });
  if (Number(req.headers.get("content-length") ?? 0) > MAX_UPLOAD) return NextResponse.json({ error: "Too large (10 MB at most)." }, { status: 413 });
  const ip = clientKey(req);
  if (!allowAttempt(`gup:${c.guest.id}`, limits().guest.uploadsPerDay, 86_400_000)) {
    audit("guest.rate_limited", "upload", ip, { actor: actorId(c), group: gid });
    return NextResponse.json({ error: "Too many uploads today." }, { status: 429 });
  }
  const body = await req.arrayBuffer();
  if (body.byteLength > MAX_UPLOAD) return NextResponse.json({ error: "Too large (10 MB at most)." }, { status: 413 });
  const r = await upload(c, body, type, req.headers.get("x-filename"));
  audit("guest.upload", `${body.byteLength} bytes ${type}${r.ok ? "" : ` (backend ${r.status})`}`, ip, { actor: actorId(c), group: gid });
  return new Response(r.body, { status: r.status, headers: { "content-type": "application/json" } });
}
