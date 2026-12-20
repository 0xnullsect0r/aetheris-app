// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import "server-only";
import { NextResponse } from "next/server";
import { getDevice, type Device } from "@/lib/devices";
import { onPresenceChange, presenceFor, presenceJson } from "@/lib/presence";

/** How often an open device stream rechecks its device (revoked, expired, scopes changed). */
export const RECHECK_MS = () => Number(process.env.DEVICE_RECHECK_MS) || 20_000;

/**
 * Passes a device's long-lived stream (the event stream, the device channel) through, closing it within
 * RECHECK_MS once the device is removed, its token expires or its scopes change (docs/protocol.md,
 * "Devices"). `onClose` runs once when the stream ends for any reason.
 */
export function guardDeviceStream(res: Response, device: Device, signal: AbortSignal, onClose: () => void = () => {}, opts: { presence?: boolean } = {}): Response {
  if (!res.ok || !res.body) return res;
  const reader = res.body.getReader();
  // The device channel also carries `presence` events (docs/protocol.md, "Presence"): one now, then one whenever
  // this device's hold changes (another client became active or stopped), so a desktop holds its own toasts.
  let pushFrame: ((b: Uint8Array) => void) | null = null;
  let lastHold: string | null = null;
  const presenceFrame = () => {
    const v = presenceJson(presenceFor({ deviceId: device.id, kind: device.kind }));
    const sig = `${v.hold}:${v.held_until}`;
    if (sig === lastHold) return null;
    lastHold = sig;
    return new TextEncoder().encode(`event: presence\ndata: ${JSON.stringify({ ts: Date.now() / 1000, thread: "device", kind: "presence", data: v })}\n\n`);
  };
  const offPresence = opts.presence
    ? onPresenceChange(() => {
        const f = presenceFrame();
        if (f && pushFrame) pushFrame(f);
      })
    : () => {};
  const scopes = device.scopes.join(" ");
  let ended = false;
  const end = () => {
    if (ended) return;
    ended = true;
    clearInterval(check);
    offPresence();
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
    start(ctl) {
      if (!opts.presence) return;
      pushFrame = (b) => {
        if (!ended) {
          try {
            ctl.enqueue(b);
          } catch {
            /* closed */
          }
        }
      };
      const f = presenceFrame();
      if (f) ctl.enqueue(f);
    },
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
