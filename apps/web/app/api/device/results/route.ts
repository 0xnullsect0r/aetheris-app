// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { isResponse, requireDeviceScope } from "@/lib/auth";
import { forward } from "@/lib/backend";

export const runtime = "nodejs";

/**
 * POST /api/device/results {rid, status, …} (docs/protocol.md, "Device channel"): the device's answer to a
 * channel request (approved and done, denied, failed). The backend matches it to the request by id and
 * device, so a device can only answer what was sent to it.
 */
export async function POST(req: Request) {
  const d = requireDeviceScope(req, null);
  if (isResponse(d)) return d;
  return forward(req, "device/results", d);
}
