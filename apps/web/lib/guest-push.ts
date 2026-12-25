// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import "server-only";
import webpush from "web-push";
import { all, now, run } from "@/lib/db";
import { isGranted } from "@/lib/grants";
import { vapid } from "@/lib/push";
import { publicUrl } from "@/lib/public-url";

/**
 * Web Push for guests (docs/guests.md): the installed guest app (iOS 16.4+ only from the home screen) subscribes; the
 * orchestrator says whom to notify with a live `guest_notify` event (an agent's answer to the guest's message, or a
 * message in an agent's thread that pings them: "To: andrew", @andrew, ping_guest; never for their own messages). The
 * payload is the agent and a short line; the service worker (/g/sw.js) shows it and opens that agent's thread.
 */
export interface GuestPushPayload { title: string; body: string; url: string; tag: string }

type Ev = { id?: number; thread?: string; kind?: string; data?: Record<string, unknown> };

/**
 * Who gets what for this event (pure but for the grant check; tests cover it): a `guest_notify` {guest_ids, agent,
 * title, event_id, sender_tag, preview} → those guests that still have the agent.
 */
export function guestNotification(e: Ev): { guests: number[]; event: number; payload: GuestPushPayload } | null {
  if (e.kind !== "guest_notify") return null;
  const d = e.data ?? {};
  const agent = typeof d.agent === "string" ? d.agent : "";
  const ids = Array.isArray(d.guest_ids) ? d.guest_ids.map(Number).filter((n) => Number.isInteger(n) && n > 0) : [];
  const guests = ids.filter((g) => isGranted(g, agent));
  if (!agent || !guests.length) return null;
  const text = String(d.preview ?? "").replace(/```[\s\S]*?```/g, "[code]").replace(/[*_`#>]+/g, "").replace(/\s+/g, " ").trim();
  const who = String(d.sender_tag ?? "").replace(/ \(agent\)$/, "") || String(d.title ?? agent);
  return {
    guests, event: Number(d.event_id) || 0,
    payload: { title: String(d.title || agent), body: `${who}: ${text.length > 180 ? `${text.slice(0, 179)}…` : text}`, url: `/g/${encodeURIComponent(agent)}`, tag: `agent-${agent}` },
  };
}

export function saveSubscription(guestId: number, sub: { endpoint: string; keys: { p256dh: string; auth: string } }) {
  run("INSERT INTO guest_push (endpoint, guest_id, p256dh, auth, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(endpoint) DO UPDATE SET guest_id = excluded.guest_id, p256dh = excluded.p256dh, auth = excluded.auth, failures = 0",
    sub.endpoint, guestId, sub.keys.p256dh, sub.keys.auth, now());
}

export function removeSubscription(guestId: number, endpoint: string) {
  run("DELETE FROM guest_push WHERE guest_id = ? AND endpoint = ?", guestId, endpoint);
}

/** (guest, event) pairs already notified: an answer that also pings the guest arrives twice. */
const sentFor = new Set<string>();

export async function notifyGuests(e: Ev): Promise<number> {
  const n = guestNotification(e);
  if (!n) return 0;
  const who = n.guests.filter((g) => !n.event || !sentFor.has(`${g}:${n.event}`));
  for (const g of who) if (n.event) sentFor.add(`${g}:${n.event}`);
  if (sentFor.size > 5000) sentFor.clear();
  if (!who.length) return 0;
  const subs = all<{ endpoint: string; p256dh: string; auth: string; guest_id: number }>(
    `SELECT p.endpoint, p.p256dh, p.auth, p.guest_id FROM guest_push p JOIN guests g ON g.id = p.guest_id AND g.status = 'active'
      WHERE p.guest_id IN (${who.map(() => "?").join(",")})`, ...who);
  if (!subs.length) return 0;
  const keys = vapid();
  const subject = publicUrl().startsWith("https://") ? publicUrl() : "mailto:owner@localhost";
  let sent = 0;
  await Promise.all(subs.map(async (s) => {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(n.payload),
        { TTL: 3600, urgency: "normal", vapidDetails: { subject, publicKey: keys.publicKey, privateKey: keys.privateKey }, timeout: 10000 });
      run("UPDATE guest_push SET failures = 0 WHERE endpoint = ?", s.endpoint);
      sent++;
    } catch (err) {
      const code = (err as { statusCode?: number }).statusCode;
      if (code === 404 || code === 410) run("DELETE FROM guest_push WHERE endpoint = ?", s.endpoint);
      else run("UPDATE guest_push SET failures = failures + 1 WHERE endpoint = ?", s.endpoint);
    }
  }));
  run("DELETE FROM guest_push WHERE failures >= 20");
  return sent;
}
