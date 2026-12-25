// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import "server-only";
import webpush from "web-push";
import { all, now, run } from "@/lib/db";
import { getGroup, groupAddresses } from "@/lib/groups";
import { vapid } from "@/lib/push";
import { publicUrl } from "@/lib/public-url";

/**
 * Web Push for guests (docs/groups.md): the installed guest app (iOS 16.4+ only from the home screen) subscribes;
 * when an agent, Aetheris or the owner writes in a room, its active members get a notification (never for their own
 * messages, never for notes between guests). The payload is the room and a short line; the service worker
 * (/g/sw.js) shows it and opens the room.
 */
export interface GuestPushPayload { title: string; body: string; url: string; tag: string }

type Ev = { id?: number; thread?: string; kind?: string; data?: Record<string, unknown> };

/**
 * Who gets what for this event (pure: tests cover it). A room or an agent conversation (group:<gid>[/<project>]):
 * agents', Aetheris's and the owner's messages notify the group's members; a message addressed to a person
 * ("andrew", in `addresses`) notifies that person, whoever wrote it (not when they wrote it themselves).
 */
export function roomNotification(e: Ev): { gid: string; payload: GuestPushPayload; except: number | null; only?: number[] } | null {
  if (e.kind !== "message" || e.id == null || !e.thread?.startsWith("group:")) return null;
  const [gid, project] = e.thread.slice(6).split("/");
  const d = e.data ?? {};
  const actor = (d.actor ?? {}) as { type?: string; id?: string; guest_id?: string };
  const g = getGroup(gid);
  if (!g) return null;
  const addressed = Array.isArray(d.addresses) ? (d.addresses as string[]) : [];
  const people = groupAddresses(gid).filter((a) => a.kind === "person" && addressed.includes(a.id)).map((a) => Number(a.guest_id));
  const author = actor.type === "guest" ? Number(actor.id) : actor.type === "guest_agent" ? Number(actor.guest_id) : null;
  const only = people.filter((p) => p !== author);
  if (!only.length && !["agent", "aetheris", "owner"].includes(actor.type ?? "")) return null;
  const text = String(d.text ?? "").replace(/```[\s\S]*?```/g, "[code]").replace(/[*_`#>]+/g, "").replace(/\s+/g, " ").trim();
  const who = String(d.sender_tag ?? (actor.type === "owner" ? "Ari" : "Aetheris")).replace(/ \(agent\)$/, "");
  const url = project ? `/g/${gid}/${project}` : `/g/${gid}`;
  return { gid, except: null, ...(only.length ? { only } : {}), payload: { title: g.name, body: `${who}: ${text.length > 180 ? `${text.slice(0, 179)}…` : text}`, url, tag: `room-${gid}${project ? `-${project}` : ""}` } };
}

export function saveSubscription(guestId: number, sub: { endpoint: string; keys: { p256dh: string; auth: string } }) {
  run("INSERT INTO guest_push (endpoint, guest_id, p256dh, auth, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(endpoint) DO UPDATE SET guest_id = excluded.guest_id, p256dh = excluded.p256dh, auth = excluded.auth, failures = 0",
    sub.endpoint, guestId, sub.keys.p256dh, sub.keys.auth, now());
}

export function removeSubscription(guestId: number, endpoint: string) {
  run("DELETE FROM guest_push WHERE guest_id = ? AND endpoint = ?", guestId, endpoint);
}

export async function notifyRoom(e: Ev): Promise<number> {
  const n = roomNotification(e);
  if (!n) return 0;
  let subs = all<{ endpoint: string; p256dh: string; auth: string; guest_id: number }>(
    `SELECT p.endpoint, p.p256dh, p.auth, p.guest_id FROM guest_push p
       JOIN guest_groups m ON m.guest_id = p.guest_id AND m.group_id = ?
       JOIN guests g ON g.id = p.guest_id AND g.status = 'active'`, n.gid);
  if (n.only) subs = subs.filter((x) => n.only!.includes(x.guest_id));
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
