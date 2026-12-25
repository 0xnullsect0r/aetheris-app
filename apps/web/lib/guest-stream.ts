// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import "server-only";
import { backendStream, scrub, type RoomEvent } from "@/lib/guest-rooms";

/**
 * A guest's event stream (docs/groups.md): the backend's stream, filtered here to the rooms the caller may see
 * (`group:<gid>` threads; messages, notices and the room's working indicator; nothing internal in them). `allowed()`
 * is asked again on every batch and every RECHECK_MS: a suspended or revoked guest, a removed membership or a
 * revoked token closes the stream (or drops that room) within seconds.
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
export function filterEvent(e: RoomEvent & { kind?: string }, groups: Set<string>): string | null {
  if (e.kind === "reset") return `event: reset\ndata: {}\n\n`;
  // a room (group:<gid>) or one agent's conversation in it (group:<gid>/<project>)
  const gid = e.thread?.startsWith("group:") ? e.thread.slice(6).split("/")[0] : null;
  if (!gid || !groups.has(gid)) return null;
  const s = scrub(e);
  if (!s) return null;
  return `${s.id != null ? `id: ${s.id}\n` : ""}event: ${s.kind}\ndata: ${JSON.stringify(s)}\n\n`;
}

export function guestStream(since: string | null, signal: AbortSignal, allowed: () => string[] | null): Response {
  const enc = new TextEncoder();
  const ctrl = new AbortController();
  signal.addEventListener("abort", () => ctrl.abort());
  let timer: ReturnType<typeof setInterval> | null = null;
  const body = new ReadableStream<Uint8Array>({
    async start(out) {
      const close = () => {
        if (timer) clearInterval(timer);
        ctrl.abort();
        try {
          out.close();
        } catch {
          /* closed already */
        }
      };
      out.enqueue(enc.encode(": connected\n\n"));
      let groups = allowed();
      if (!groups) return close();
      timer = setInterval(() => {
        groups = allowed();
        if (!groups) close();
      }, RECHECK_MS);
      const res = await backendStream(since && /^\d+$/.test(since) ? since : null, ctrl.signal).catch(() => null);
      if (!res?.ok || !res.body) {
        out.enqueue(enc.encode(`event: error\ndata: {"error":"backend unreachable"}\n\n`));
        return close();
      }
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = "";
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          groups = allowed();
          if (!groups) break;
          const set = new Set(groups);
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
          out.enqueue(enc.encode(chunk || ": ping\n\n"));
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
