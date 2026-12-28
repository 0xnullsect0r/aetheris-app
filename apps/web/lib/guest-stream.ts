// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import "server-only";
import { guestBackendStream, scrub, type GuestApiEvent } from "@/lib/guest-api";
import type { GuestCaller } from "@/lib/guest-auth";

/**
 * A guest's event stream (docs/guests.md): the orchestrator's stream for this guest (GET /app/v1/guest/stream: their
 * granted agent threads, already in their view), filtered again here to the agents the caller may use now and to
 * messages, notices and the working indicator (known fields only). `allowed()` is asked again on every batch and
 * every RECHECK_MS: a suspended or revoked guest, a removed grant or a revoked token closes the stream (or drops that
 * agent) within seconds.
 */
export const RECHECK_MS = Number(process.env.GUEST_RECHECK_MS || 2000);

/** Parses SSE text into frames; returns the frames and the unfinished rest. */
export function parseFrames(buf: string): { frames: { event?: string; data: string; id?: string }[]; rest: string } {
  const frames: { event?: string; data: string; id?: string }[] = [];
  let i: number;
  while ((i = buf.indexOf("\n\n")) >= 0) {
    const raw = buf.slice(0, i);
    buf = buf.slice(i + 2);
    const f: { event?: string; data: string; id?: string } = { data: "" };
    for (const line of raw.split("\n")) {
      if (line.startsWith(":")) continue;
      const c = line.indexOf(":");
      const k = c < 0 ? line : line.slice(0, c);
      const v = c < 0 ? "" : line.slice(c + 1).replace(/^ /, "");
      if (k === "event") f.event = v;
      else if (k === "data") f.data += (f.data ? "\n" : "") + v;
      else if (k === "id") f.id = v;
    }
    if (f.data) frames.push(f);
  }
  return { frames, rest: buf };
}

/** The frame to pass on for this event, or null. */
export function filterEvent(e: GuestApiEvent, agents: Set<string>): string | null {
  if (e.kind === "reset") return `event: reset\ndata: {}\n\n`;
  const s = scrub(e);
  if (!s?.agent || !agents.has(s.agent)) return null;
  return `${s.id != null ? `id: ${s.id}\n` : ""}event: ${s.kind}\ndata: ${JSON.stringify(s)}\n\n`;
}

export function guestStream(c: GuestCaller, since: string | null, signal: AbortSignal, allowed: () => string[] | null): Response {
  const enc = new TextEncoder();
  const ctrl = new AbortController();
  signal.addEventListener("abort", () => ctrl.abort());
  let timer: ReturnType<typeof setInterval> | null = null;
  const body = new ReadableStream<Uint8Array>({
    async start(out) {
      let done = false;
      // nothing is written once closed (the recheck may close it while the backend call or a read is pending)
      const send = (s: string) => {
        if (!done) out.enqueue(enc.encode(s));
      };
      const close = () => {
        done = true;
        if (timer) clearInterval(timer);
        ctrl.abort();
        try {
          out.close();
        } catch {
          /* closed already */
        }
      };
      send(": connected\n\n");
      let agents = allowed();
      if (!agents) return close();
      timer = setInterval(() => {
        agents = allowed();
        if (!agents) close();
      }, RECHECK_MS);
      const res = await guestBackendStream(c, since && /^\d+$/.test(since) ? since : null, ctrl.signal).catch(() => null);
      if (done) return;
      if (!res?.ok || !res.body) {
        send(`event: error\ndata: {"error":"backend unreachable"}\n\n`);
        return close();
      }
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = "";
      try {
        for (;;) {
          const r = await reader.read();
          if (r.done || done) break;
          const value = r.value;
          agents = allowed();
          if (!agents) break;
          const set = new Set(agents);
          const p = parseFrames(buf + dec.decode(value, { stream: true }));
          buf = p.rest;
          let chunk = "";
          for (const f of p.frames) {
            try {
              const frame = filterEvent(JSON.parse(f.data), set);
              if (frame) chunk += frame;
            } catch {
              /* not an event */
            }
          }
          send(chunk || ": ping\n\n");
        }
      } catch {
        /* aborted or the backend went away */
      }
      close();
    },
    cancel() {
      if (timer) clearInterval(timer);
      ctrl.abort();
    },
  });
  return new Response(body, { headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache, no-transform", connection: "keep-alive", "x-accel-buffering": "no" } });
}
