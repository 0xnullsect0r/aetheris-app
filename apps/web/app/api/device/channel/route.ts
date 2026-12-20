// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { isResponse, requireDeviceScope } from "@/lib/auth";
import { forward } from "@/lib/backend";
import { guardDeviceStream } from "@/lib/device-stream";
import { audit } from "@/lib/db";
import { getDevice, markOnline, setCaps } from "@/lib/devices";
import { parseCaps } from "@/lib/scopes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/device/channel?caps=exec,screenshot,clipboard,notify,open_url (docs/protocol.md, "Device channel"):
 * the device's own SSE channel. Opening it reports the device's caps and marks it online until it closes.
 * Aetheris sends `request` events on it (only for actions the device has both the cap and the scope for);
 * the device answers each with POST /api/device/results.
 */
export async function GET(req: Request) {
  const d = requireDeviceScope(req, null);
  if (isResponse(d)) return d;
  const caps = parseCaps(new URL(req.url).searchParams.get("caps"));
  setCaps(d.id, caps);
  const dev = getDevice(d.id) ?? d;
  const res = await forward(req, "device/channel", dev);
  if (!res.ok || !res.body) return res;
  // Online while the stream is open; it closes once the device is removed, expires or is re-scoped.
  const close = markOnline(d.id);
  audit("device.online", `${d.name} [${caps.join(" ")}]`);
  return guardDeviceStream(res, dev, req.signal, close, { presence: true });
}
