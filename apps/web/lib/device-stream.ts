// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import "server-only";
import { NextResponse } from "next/server";
import { getDevice, type Device } from "@/lib/devices";

/** How often an open device stream rechecks its device (revoked, expired, scopes changed). */
export const RECHECK_MS = () => Number(process.env.DEVICE_RECHECK_MS) || 20_000;

/**
 * Passes a device's long-lived stream (the event stream, the device channel) through, closing it within
 * RECHECK_MS once the device is removed, its token expires or its scopes change (docs/protocol.md,
 * "Devices"). `onClose` runs once when the stream ends for any reason.
 */
export function guardDeviceStream(res: Response, device: Device, signal: AbortSignal, onClose: () => void = () => {}): Response {
  if (!res.ok || !res.body) return res;
  const reader = res.body.getReader();
  const scopes = device.scopes.join(" ");
  let ended = false;
  const end = () => {
    if (ended) return;
    ended = true;
    clearInterval(check);
    onClose();
  };
  const check = setInterval(() => {
    const now = getDevice(device.id);
    if (!now || (now.expires_at && now.expires_at < Date.now() / 1000) || now.scopes.join(" ") !== scopes) {
      end();
      void reader.cancel().catch(() => {});
    }
  }, RECHECK_MS());
  const body = new ReadableStream<Uint8Array>({
    async pull(ctl) {
      try {
        const { done, value } = await reader.read();
        if (done) {
          end();
          ctl.close();
        } else ctl.enqueue(value);
      } catch {
        end();
        try {
          ctl.close();
        } catch {
          /* already closed */
        }
      }
    },
    cancel() {
      end();
      void reader.cancel().catch(() => {});
    },
  });
  signal.addEventListener("abort", end);
  return new NextResponse(body, { status: 200, headers: res.headers });
}
