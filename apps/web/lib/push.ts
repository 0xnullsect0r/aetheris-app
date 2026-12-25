// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import "server-only";
import webpush from "web-push";
import { backendToken, backendUrl } from "@/lib/backend";
import { all, getSettings, kvGet, kvSet, run } from "@/lib/db";
import { deviceHeld } from "@/lib/presence";

/**
 * Push to paired phones (docs/push.md). The web server follows the orchestrator's event stream and,
 * for what the owner should hear about at once, sends an encrypted WebPush message (RFC 8291) to
 * each phone's UnifiedPush endpoint: a distributor of the owner's choice (a self-hosted ntfy, the
 * ntfy app with ntfy.sh, or any other UnifiedPush distributor). No Google service is involved.
 * Only the phone can decrypt; the distributor sees ciphertext.
 *
 * What is pushed: every message Aetheris writes (any thread), every question that needs the owner,
 * and milestones (a worker's own progress notes). The phone decides whether to show it (not while
 * that thread is open) and on which channel.
 */
export type PushKind = "message" | "question" | "milestone";
export interface PushPayload {
  v: 1;
  kind: PushKind;
  thread: string;
  title: string;
  body: string;
  event_id: number;
  qid?: string;
  /** A question's answer choices (the phone offers them as notification actions, also on a watch). */
  options?: string[];
}

interface AeEvent {
  id?: number;
  ts: number;
  thread: string;
  kind: string;
  turn?: string;
  data: Record<string, unknown>;
}

const str = (v: unknown) => (typeof v === "string" ? v : "");
const clip = (s: string, n = 400) => {
  const t = s.replace(/```[\s\S]*?```/g, "[code]").replace(/[*_`#>]+/g, "").replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};
const threadTitle = (t: string) => (t === "main" ? "Aetheris" : t.startsWith("project:") ? t.slice(8) : t);

/** The notification an event deserves, or null. Pure (tests cover it). */
export function classify(e: AeEvent, settings = { notifyMessages: true, notifyQuestions: true, notifyMilestones: true }): PushPayload | null {
  if (e.id == null) return null;
  const d = e.data ?? {};
  if (e.kind === "message" && str(d.role) === "assistant" && str(d.source) === "aetheris" && settings.notifyMessages) {
    const imgs = Array.isArray(d.attachments) ? d.attachments.length : 0;
    const body = clip(str(d.text)) || (imgs ? `Sent ${imgs === 1 ? "an image" : `${imgs} images`}` : "");
    if (!body) return null;
    return { v: 1, kind: "message", thread: e.thread, title: e.thread === "main" ? "Aetheris" : `Aetheris · ${threadTitle(e.thread)}`, body, event_id: e.id };
  }
  // A guest (or a guest's AI) writing in an agent's thread: the owner hears of it (as the Android live rule does).
  if (e.kind === "message" && e.thread.startsWith("project:") && settings.notifyMessages) {
    const actor = (d.actor ?? null) as { type?: unknown; name?: unknown } | null;
    const type = str(actor?.type);
    if (type === "guest" || type === "guest_agent") {
      const imgs = Array.isArray(d.attachments) ? d.attachments.length : 0;
      const body = clip(str(d.text)) || (imgs ? `Sent ${imgs === 1 ? "an image" : `${imgs} images`}` : "");
      if (!body) return null;
      const name = str(d.sender_tag) || str(actor?.name) || (type === "guest_agent" ? "Guest's AI" : "Guest");
      const who = type === "guest_agent" && !/\bAI\b/.test(name) ? `${name} · AI` : name;
      return { v: 1, kind: "message", thread: e.thread, title: `${who} → ${threadTitle(e.thread)}`, body, event_id: e.id };
    }
  }
  // Guests (docs/guests.md): "major things" (an approval asked, a blocked action, an injection-looking guest message,
  // a redaction) come as main-thread notices marked for push. Always pushed: they need the owner.
  if (e.kind === "notice" && str(d.source) === "group_alert" && d.push === true) {
    const body = clip(str(d.text));
    return body ? { v: 1, kind: "message", thread: e.thread, title: "Aetheris · guests", body, event_id: e.id } : null;
  }
  // A question reaches both the project thread and main: notify once, for the project's copy.
  if (e.kind === "question" && settings.notifyQuestions && (e.thread !== "main" || !str(d.project))) {
    return { v: 1, kind: "question", thread: e.thread, title: `Question · ${str(d.project) || threadTitle(e.thread)}`, body: clip(str(d.question), 600), event_id: e.id, qid: str(d.qid), options: Array.isArray(d.options) ? d.options.filter((o): o is string => typeof o === "string").slice(0, 5) : [] };
  }
  if (e.kind === "notice" && str(d.source) === "worker_note" && settings.notifyMilestones) {
    const body = clip(str(d.text));
    return body ? { v: 1, kind: "milestone", thread: e.thread, title: `${threadTitle(e.thread)}`, body, event_id: e.id } : null;
  }
  return null;
}

/** VAPID keys of this instance (made once). Distributors that ask for VAPID get them; others ignore them. */
export function vapid(): { publicKey: string; privateKey: string } {
  const pub = kvGet("push.vapid.public");
  const priv = kvGet("push.vapid.private");
  if (pub && priv) return { publicKey: pub, privateKey: priv };
  const k = webpush.generateVAPIDKeys();
  kvSet("push.vapid.public", k.publicKey);
  kvSet("push.vapid.private", k.privateKey);
  return k;
}

interface Target {
  id: number;
  push_endpoint: string;
  push_p256dh: string;
  push_auth: string;
}

/**
 * Sends one payload to every phone and watch with a push endpoint, except those held by presence (the owner is
 * active on another client: lib/presence.ts). Gone endpoints (404/410) are dropped.
 */
export async function sendToDevices(p: PushPayload, held: (deviceId: number) => boolean = deviceHeld): Promise<number> {
  const targets = all<Target>("SELECT id, push_endpoint, push_p256dh, push_auth FROM devices WHERE push_endpoint IS NOT NULL AND push_p256dh IS NOT NULL AND push_auth IS NOT NULL").filter((t) => !held(t.id));
  if (!targets.length) return 0;
  const keys = vapid();
  const subject = process.env.PUBLIC_URL?.trim() || "https://localhost";
  let sent = 0;
  await Promise.all(
    targets.map(async (t) => {
      try {
        await webpush.sendNotification(
          { endpoint: t.push_endpoint, keys: { p256dh: t.push_p256dh, auth: t.push_auth } },
          JSON.stringify(p),
          { TTL: p.kind === "question" ? 86400 : 3600, urgency: p.kind === "question" ? "high" : "normal", vapidDetails: { subject, publicKey: keys.publicKey, privateKey: keys.privateKey }, timeout: 10000 },
        );
        sent++;
        run("UPDATE devices SET push_failures = 0 WHERE id = ?", t.id);
      } catch (e) {
        const code = (e as { statusCode?: number }).statusCode;
        if (code === 404 || code === 410) run("UPDATE devices SET push_endpoint = NULL, push_failures = 0 WHERE id = ?", t.id);
        else run("UPDATE devices SET push_failures = push_failures + 1 WHERE id = ?", t.id);
        console.warn(`[push] device ${t.id}: ${code ?? ""} ${(e as Error).message?.slice(0, 120)}`);
      }
    }),
  );
  return sent;
}

declare global {
  var __aethNotifier: { running: boolean } | undefined;
}

/**
 * Follows the orchestrator's stream from the last event handled (kept in settings, so a restart
 * neither misses nor repeats), and pushes. Reconnects with backoff. Started once per process.
 */
export function startNotifier() {
  if (globalThis.__aethNotifier?.running) return;
  globalThis.__aethNotifier = { running: true };
  void (async () => {
    let wait = 2000;
    for (;;) {
      const token = backendToken();
      if (!token) {
        await new Promise((r) => setTimeout(r, 60_000));
        continue;
      }
      try {
        let since = Number(kvGet("push.since") || 0);
        if (!since) {
          // First start: from now on only (no flood of old events).
          const r = await fetch(`${backendUrl()}/app/v1/threads`, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(10000) });
          const j = (await r.json()) as { threads?: { last?: { event_id?: number } | null }[] };
          since = Math.max(0, ...(j.threads ?? []).map((t) => t.last?.event_id ?? 0));
          kvSet("push.since", String(since));
        }
        const res = await fetch(`${backendUrl()}/app/v1/stream?since=${since}`, { headers: { authorization: `Bearer ${token}` } });
        if (!res.ok || !res.body) throw new Error(`stream ${res.status}`);
        wait = 2000;
        const reader = res.body.getReader();
        const dec = new TextDecoder();
        let buf = "";
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          let i;
          while ((i = buf.indexOf("\n\n")) >= 0) {
            const frame = buf.slice(0, i);
            buf = buf.slice(i + 2);
            const data = frame.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trimStart()).join("\n");
            if (!data) continue;
            let e: AeEvent;
            try {
              e = JSON.parse(data) as AeEvent;
            } catch {
              continue;
            }
            if (e.kind === "reset" && e.id) {
              kvSet("push.since", String(e.id));
              continue;
            }
            const p = classify(e, getSettings());
            if (p) await sendToDevices(p);   // each device skipped while the owner is active on another client
            if (e.kind === "guest_notify") await (await import("@/lib/guest-push")).notifyGuests(e).catch(() => 0);
            if (e.id) kvSet("push.since", String(e.id));
          }
        }
      } catch (e) {
        console.warn(`[push] stream: ${(e as Error).message?.slice(0, 160)}; retrying in ${wait / 1000}s`);
      }
      await new Promise((r) => setTimeout(r, wait));
      wait = Math.min(wait * 2, 60_000);
    }
  })();
}
