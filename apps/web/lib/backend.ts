// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import "server-only";
import type { Device } from "@/lib/devices";
import type { Scope } from "@/lib/scopes";

/**
 * The Aetheris backend (docs/protocol.md): AETHERIS_API_URL (e.g. http://aetheris:8787) and
 * AETHERIS_APP_TOKEN. The token stays on this server; browsers and phones only ever talk to us.
 */
export const backendUrl = () => (process.env.AETHERIS_API_URL?.trim() || "http://aetheris:8787").replace(/\/+$/, "");
/**
 * The control service (the backend's aetheris/control_service.py, docs/protocol.md "Owner controls"): a tiny process
 * beside the orchestrator that keeps Stop working while the orchestrator's own event loop is wedged.
 * AETHERIS_CONTROL_URL, default AETHERIS_API_URL on port 8788.
 */
export function controlUrl(): string {
  const set = process.env.AETHERIS_CONTROL_URL?.trim();
  if (set) return set.replace(/\/+$/, "");
  try {
    const u = new URL(backendUrl());
    u.port = "8788";
    return u.origin;
  } catch {
    return "http://aetheris:8788";
  }
}
export const backendToken = () => process.env.AETHERIS_APP_TOKEN?.trim() || readTokenFile();

function readTokenFile(): string {
  const f = process.env.AETHERIS_APP_TOKEN_FILE?.trim();
  if (!f) return "";
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return (require("node:fs") as typeof import("node:fs")).readFileSync(f, "utf8").trim();
  } catch {
    return "";
  }
}

/**
 * The forwarded paths, and the methods each allows. Anything else is 404 here, so the browser
 * can never reach a backend route that isn't part of the app protocol.
 */
const ROUTES: [RegExp, string, Scope | "device"][] = [
  [/^info$/, "GET", "status"],
  [/^status$/, "GET", "status"],
  [/^usage$/, "GET", "status"],
  [/^usage$/, "POST", "chat"],
  [/^usage\/priority$/, "PUT", "chat"],
  [/^threads$/, "GET", "status"],
  [/^threads\/[^/]+\/events$/, "GET", "status"],
  [/^search$/, "GET", "status"],
  [/^threads\/[^/]+\/messages$/, "POST", "chat"],
  [/^threads\/[^/]+\/control$/, "POST", "chat"],
  // The owner's controls over Aetheris itself (docs/protocol.md, "Owner controls"): hold, stop every agent, read now.
  [/^control$/, "GET", "status"],
  [/^control\/hold$/, "POST", "chat"],
  [/^control\/stop-agents$/, "POST", "chat"],
  [/^control\/read-now$/, "POST", "chat"],
  [/^control\/health$/, "GET", "status"],
  [/^questions\/[^/]+\/answer$/, "POST", "chat"],
  [/^stream$/, "GET", "status"],
  [/^tts$/, "POST", "chat"],
  // The assistant's voices to pick from (docs/PLAN-ASSISTANT.md, M4): the phone's voice picker.
  [/^voices$/, "GET", "status"],
  [/^stt$/, "POST", "chat"],
  [/^attachments$/, "POST", "chat"],
  [/^attachments\/att_[0-9a-f]{8,64}$/, "GET", "status"],
  // The device channel (docs/protocol.md, "Device channel"): a paired device's own, never a browser's.
  // Reached through /api/device/channel and /api/device/results, which add who the device is.
  [/^device\/channel$/, "GET", "device"],
  [/^device\/results$/, "POST", "device"],
];

/** Uploads (docs/protocol.md, "Attachments"): raw bytes, at most this many. */
export const MAX_UPLOAD = 10 * 1024 * 1024;
const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);
/** Attachment types the web passes on (the backend decides from the bytes; text is capped at 1 MB there). */
const UPLOAD_TYPES = new Set([...IMAGE_TYPES, "application/pdf", "text/plain", "text/markdown", "text/csv", "application/json", "application/octet-stream"]);
/** Speech for POST stt (docs/protocol.md, "Voice"). */
const AUDIO_TYPES = new Set(["audio/ogg", "audio/webm", "audio/wav", "audio/x-wav", "audio/wave", "audio/mpeg", "audio/mp4", "audio/aac", "audio/flac", "application/octet-stream"]);
/** Served inline by attachments/{id}: images only; anything else downloads. */
const INLINE_TYPES = IMAGE_TYPES;

/** The backend path for URL segments, or null when not forwarded. Segments are re-encoded one by one. */
export function forwardPath(segments: string[], method: string): string | null {
  return forwardRoute(segments, method)?.path ?? null;
}

/** The forwarded path and what a caller needs for it: a scope, or "device" (a device's own channel). */
export function forwardRoute(segments: string[], method: string): { path: string; need: Scope | "device" } | null {
  if (!segments.length || segments.some((s) => !s || s === "." || s === ".." || s.length > 300)) return null;
  const path = segments.map((s) => encodeURIComponent(s)).join("/");
  const route = ROUTES.find(([re, m]) => re.test(path) && m === method);
  return route ? { path, need: route[2] } : null;
}

/** Query keys passed through, each with its longest value (a search text may be a sentence). */
// `profile` (stt: the voice assistant's provider) and `cleanup` (stt: the dictation polish) were once dropped here,
// so the assistant's speech went to the default, slower recogniser.
const QUERY_KEYS = new Map([["before", 40], ["after", 40], ["limit", 40], ["since", 40], ["q", 200], ["thread", 300], ["profile", 40], ["cleanup", 4], ["ping", 1]]);

/**
 * Forwards one request. `stream` keeps the body streaming (SSE). `device`: the paired device calling,
 * sent to the backend as X-Aetheris-Device-* headers (its id, kind, scopes and reported caps); the
 * backend trusts them because only this server holds the app token.
 */
/**
 * An SSE body that starts with a comment at once. Without `since` the backend writes nothing until its first ping
 * (15 s), and until the first bytes nothing between here and the client has to pass the response on: the voice
 * assistant waited 8 s for its stream to open and said it couldn't reach Aetheris.
 */
export function withOpening(body: ReadableStream<Uint8Array> | null): ReadableStream<Uint8Array> {
  const reader = body?.getReader();
  return new ReadableStream<Uint8Array>({
    start(c) { c.enqueue(new TextEncoder().encode(": connected\n\n")); },
    async pull(c) {
      if (!reader) return c.close();
      const { done, value } = await reader.read();
      if (done) c.close();
      else c.enqueue(value);
    },
    cancel(reason) { return reader?.cancel(reason); },
  });
}

export async function forward(req: Request, path: string, device?: Device | null, extra?: { headers?: Record<string, string>; body?: string }): Promise<Response> {
  const token = backendToken();
  if (!token) return Response.json({ error: "AETHERIS_APP_TOKEN is not set on the web server" }, { status: 503 });
  const inUrl = new URL(req.url);
  const out = new URL(`${backendUrl()}/app/v1/${path}`);
  for (const [k, v] of inUrl.searchParams) {
    const max = QUERY_KEYS.get(k);
    if (max) out.searchParams.set(k, v.slice(0, max));
  }
  const isStream = path === "stream" || path === "device/channel";
  // EventSource reconnects send Last-Event-ID: resume exactly from there.
  const last = req.headers.get("last-event-id");
  if (isStream && last && /^\d+$/.test(last)) out.searchParams.set("since", last);
  const headers: Record<string, string> = { authorization: `Bearer ${token}` };
  // For a message without a `surface` (an older client), the orchestrator infers one from the client's own browser
  // User-Agent (docs/protocol.md, "Surfaces"); this server's fetch would otherwise show it Node's.
  const ua = req.headers.get("user-agent");
  if (ua) headers["x-aetheris-client-user-agent"] = ua.slice(0, 400);
  if (device) {
    headers["x-aetheris-device-id"] = String(device.id);
    headers["x-aetheris-device-kind"] = device.kind;
    headers["x-aetheris-device-name"] = encodeURIComponent(device.name).slice(0, 300);
    headers["x-aetheris-device-scopes"] = device.scopes.join(" ");
    headers["x-aetheris-device-caps"] = device.caps.join(" ");
  }
  let body: string | ArrayBuffer | undefined;
  const raw = req.method === "POST" && (path === "attachments" || path === "stt");
  if (raw) {
    const type = (req.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
    const ok = path === "stt" ? AUDIO_TYPES : UPLOAD_TYPES;
    if (!ok.has(type)) {
      const what = path === "stt" ? "audio (ogg, webm, wav, mp3, m4a or flac)" : "images (PNG, JPEG, WebP, GIF), PDF or text";
      return Response.json({ error: `only ${what}` }, { status: 415 });
    }
    if (Number(req.headers.get("content-length") ?? 0) > MAX_UPLOAD) return Response.json({ error: "too large (10 MB at most)" }, { status: 413 });
    body = await req.arrayBuffer();
    if (body.byteLength > MAX_UPLOAD) return Response.json({ error: "too large (10 MB at most)" }, { status: 413 });
    headers["content-type"] = type;
    const name = req.headers.get("x-filename");
    if (name) headers["x-filename"] = encodeURIComponent(decodeURIComponentSafe(name)).slice(0, 300);
  } else if (req.method === "POST" || req.method === "PUT") {
    body = extra?.body ?? (await req.text());
    if (body.length > 256_000) return Response.json({ error: "too large" }, { status: 413 });
    headers["content-type"] = "application/json";
  }
  Object.assign(headers, extra?.headers ?? {});
  let res: Response;
  try {
    res = await fetch(out, { method: req.method, headers, body, signal: req.signal, cache: "no-store" });
  } catch {
    return Response.json({ error: "backend unreachable" }, { status: 502 });
  }
  const type = res.headers.get("content-type") ?? "application/json";
  if (isStream && res.ok) {
    return new Response(withOpening(res.body), {
      status: 200,
      headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache, no-transform", connection: "keep-alive", "x-accel-buffering": "no" },
    });
  }
  if (path.startsWith("attachments/") && res.ok) {
    // Immutable by id; private (only the owner's browser caches it). nosniff: served as the stored type only.
    return new Response(res.body, {
      status: 200,
      headers: {
        "content-type": INLINE_TYPES.has(type.split(";")[0]) ? type : "application/octet-stream",
        ...(INLINE_TYPES.has(type.split(";")[0]) ? {} : { "content-disposition": "attachment" }),
        "cache-control": "private, max-age=31536000, immutable",
        "x-content-type-options": "nosniff",
        "content-security-policy": "default-src 'none'; sandbox",
      },
    });
  }
  return new Response(res.body, { status: res.status, headers: { "content-type": type, "cache-control": "no-store" } });
}

/** The control routes the control service answers (Stop Aetheris / Resume, Stop all agents, its health). */
/** GET control too: the service answers it from the database while the orchestrator is wedged, so the app keeps
 * showing its Stop buttons (they are hidden until GET control answers). */
export const CONTROL_SERVICE_PATHS = new Set(["control", "control/hold", "control/stop-agents", "control/health"]);
/**
 * How long the control service gets. Its forced paths take ~20 s (control_service.py: Stop = brain 3 s + busy grace 5 s,
 * remote kills 4 s, the DB hold 4 s, health probes 6 s; Stop all = scan 4 s + sweep 4.5 s + rescan 4 s + DB 4 s).
 * The health check is quick or it isn't answering.
 */
export const CONTROL_TIMEOUT_MS = 25_000;
export const CONTROL_HEALTH_TIMEOUT_MS = 5_000;
/** GET control: the service asks the orchestrator 2.5 s, then reads the database. */
export const CONTROL_STATE_TIMEOUT_MS = 7_000;
/**
 * The control service's statuses that mean "ask the orchestrator instead": 404 (no AETHERIS_APP_TOKEN on the service,
 * or an older one without the route), 405, and 500/502/504 (it crashed, or a proxy in front of it couldn't reach it).
 * Everything else is its real answer and is passed on: 401 (the same token the orchestrator checks: it would refuse
 * too), 409 (Stop all needs confirm; `would_stop` comes from a real process scan), 422 (bad action: the same on the
 * orchestrator), and 503 (resume failed: the service already asked the orchestrator and then tried the database).
 */
const CONTROL_FALLBACK = new Set([404, 405, 500, 502, 504]);

/**
 * A control request: to the control service first (it works while the orchestrator is wedged: asks it, and acts on
 * the real processes when it doesn't answer). The orchestrator's own route answers only when the service couldn't
 * have acted: it can't be reached (connection refused, DNS: fails fast) or answers a status in CONTROL_FALLBACK. A
 * POST that was sent and then timed out is NOT re-sent to the orchestrator (the service may still be stopping things;
 * a second Stop would act twice): 504, check status in a moment. The service's answer is passed on as it is: its
 * `text` says honestly what happened. `device`: the paired device calling, for the orchestrator's route.
 */
export async function forwardControl(req: Request, path: string, device?: Device | null): Promise<Response> {
  const token = backendToken();
  if (!token) return Response.json({ error: "AETHERIS_APP_TOKEN is not set on the web server" }, { status: 503 });
  const body = req.method === "POST" ? await req.text() : undefined;
  if (body && body.length > 256_000) return Response.json({ error: "too large" }, { status: 413 });
  // A stop's body is a JSON object ({action}, {confirm: true}); anything else is refused here, before it can reach
  // the control service or (as a fallback) the orchestrator.
  if (body?.trim() && !isJsonObject(body)) return Response.json({ error: "the body must be a JSON object" }, { status: 400 });
  const timeout = AbortSignal.timeout(req.method !== "GET" ? CONTROL_TIMEOUT_MS : path === "control" ? CONTROL_STATE_TIMEOUT_MS : CONTROL_HEALTH_TIMEOUT_MS);
  try {
    const res = await fetch(`${controlUrl()}/app/v1/${path}`, {
      method: req.method,
      headers: { authorization: `Bearer ${token}`, ...(body !== undefined ? { "content-type": "application/json" } : {}) },
      body,
      cache: "no-store",
      signal: AbortSignal.any([timeout, req.signal]),
    });
    if (!CONTROL_FALLBACK.has(res.status)) {
      // Read whole here (a small JSON answer), so the timeout can't cut it off after we've returned.
      const data = await res.arrayBuffer();
      return new Response(data, { status: res.status, headers: { "content-type": res.headers.get("content-type") ?? "application/json", "cache-control": "no-store", "x-aetheris-control": "service" } });
    }
    await res.body?.cancel().catch(() => {});
  } catch {
    if (req.signal.aborted) return Response.json({ error: "cancelled" }, { status: 499 });
    // Sent, then too slow: the service may be acting. Never send a Stop twice; a health check may ask the orchestrator.
    if (timeout.aborted && req.method !== "GET") {
      return Response.json({ error: "The control service is still working; check status in a moment." }, { status: 504, headers: { "cache-control": "no-store", "x-aetheris-control": "service" } });
    }
    /* unreachable: the orchestrator's own route */
  }
  const headers: Record<string, string> = { "content-type": "application/json" };
  const ua = req.headers.get("user-agent");
  if (ua) headers["user-agent"] = ua;
  const again = new Request(req.url, { method: req.method, headers, body, signal: req.signal });
  const res = await forward(again, path, device);
  const h = new Headers(res.headers);
  h.set("x-aetheris-control", "brain");
  return new Response(res.body, { status: res.status, headers: h });
}

function isJsonObject(text: string): boolean {
  try {
    const v: unknown = JSON.parse(text);
    return !!v && typeof v === "object" && !Array.isArray(v);
  } catch {
    return false;
  }
}

function decodeURIComponentSafe(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** A JSON GET against the backend from server code (pages). Null when it fails. */
export async function backendJson<T>(path: string): Promise<T | null> {
  const token = backendToken();
  if (!token) return null;
  try {
    const r = await fetch(`${backendUrl()}/app/v1/${path}`, { headers: { authorization: `Bearer ${token}` }, cache: "no-store", signal: AbortSignal.timeout(5000) });
    return r.ok ? ((await r.json()) as T) : null;
  } catch {
    return null;
  }
}
