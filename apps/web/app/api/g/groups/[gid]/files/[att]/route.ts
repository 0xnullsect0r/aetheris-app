// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { callerGroup, guestCaller, isGuestResponse, notFound } from "@/lib/guest-auth";
import { roomFile } from "@/lib/guest-rooms";

export const runtime = "nodejs";

const IMAGE = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);

/** An attachment of a room the caller may see (the backend serves only attachments used in that room). */
export async function GET(req: Request, ctx: { params: Promise<{ gid: string; att: string }> }) {
  const c = await guestCaller(req);
  if (isGuestResponse(c)) return c;
  const { gid, att } = await ctx.params;
  if (!callerGroup(c, gid) || !/^att_[0-9a-f]{8,64}$/.test(att)) return notFound();
  const r = await roomFile(gid, att);
  if (!r.ok) return notFound();
  const type = (r.headers.get("content-type") ?? "").split(";")[0];
  return new Response(r.body, {
    headers: {
      "content-type": IMAGE.has(type) ? type : "application/octet-stream",
      ...(IMAGE.has(type) ? {} : { "content-disposition": "attachment" }),
      "cache-control": "private, max-age=3600",
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; sandbox",
    },
  });
}
