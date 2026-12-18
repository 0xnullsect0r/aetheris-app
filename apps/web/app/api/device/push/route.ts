// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { NextResponse } from "next/server";
import { z } from "zod";
import { run } from "@/lib/db";
import { isResponse, requireDeviceScope } from "@/lib/auth";
import { sendToDevices, vapid } from "@/lib/push";

export const runtime = "nodejs";

const Body = z.object({
  endpoint: z.string().url().max(2000).refine((u) => u.startsWith("https://") || u.startsWith("http://"), "http(s) only"),
  p256dh: z.string().min(40).max(200),
  auth: z.string().min(10).max(100),
});

/** docs/push.md. GET: this instance's VAPID public key. PUT: the phone's UnifiedPush endpoint + WebPush keys. DELETE: stop pushing. */
export async function GET(req: Request) {
  const d = requireDeviceScope(req, "notify");
  if (isResponse(d)) return d;
  if (!d) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  return NextResponse.json({ vapidPublicKey: vapid().publicKey });
}

export async function PUT(req: Request) {
  const d = requireDeviceScope(req, "notify");
  if (isResponse(d)) return d;
  if (!d) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const p = Body.safeParse(await req.json().catch(() => null));
  if (!p.success) return NextResponse.json({ error: "endpoint, p256dh and auth are required" }, { status: 422 });
  run("UPDATE devices SET push_endpoint = ?, push_p256dh = ?, push_auth = ?, push_failures = 0 WHERE id = ?", p.data.endpoint, p.data.p256dh, p.data.auth, d.id);
  return NextResponse.json({ ok: true });
}

export async function DELETE(req: Request) {
  const d = requireDeviceScope(req, "notify");
  if (isResponse(d)) return d;
  if (!d) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  run("UPDATE devices SET push_endpoint = NULL, push_p256dh = NULL, push_auth = NULL WHERE id = ?", d.id);
  return NextResponse.json({ ok: true });
}

/** POST: a test notification to every registered phone (the app's "Send a test notification"). */
export async function POST(req: Request) {
  const d = requireDeviceScope(req, "notify");
  if (isResponse(d)) return d;
  if (!d) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const n = await sendToDevices({ v: 1, kind: "message", thread: "main", title: "Aetheris", body: "Test notification: push works.", event_id: 0 });
  return NextResponse.json({ ok: n > 0, sent: n });
}
