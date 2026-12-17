// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import "server-only";

/**
 * The Aetheris backend (docs/protocol.md): AETHERIS_API_URL (e.g. http://aetheris:8787) and
 * AETHERIS_APP_TOKEN. The token stays on this server; browsers and phones only ever talk to us.
 */
export const backendUrl = () => (process.env.AETHERIS_API_URL?.trim() || "http://aetheris:8787").replace(/\/+$/, "");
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
const ROUTES: [RegExp, string][] = [
  [/^info$/, "GET"],
  [/^status$/, "GET"],
  [/^usage$/, "POST"],
  [/^threads$/, "GET"],
  [/^threads\/[^/]+\/events$/, "GET"],
  [/^search$/, "GET"],
  [/^threads\/[^/]+\/messages$/, "POST"],
  [/^threads\/[^/]+\/control$/, "POST"],
  [/^questions\/[^/]+\/answer$/, "POST"],
  [/^stream$/, "GET"],
  [/^tts$/, "POST"],
  [/^attachments$/, "POST"],
  [/^attachments\/att_[0-9a-f]{8,64}$/, "GET"],
];

/** Image uploads (docs/protocol.md, "Images"): raw bytes, at most this many. */
export const MAX_UPLOAD = 10 * 1024 * 1024;
const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);

/** The backend path for URL segments, or null when not forwarded. Segments are re-encoded one by one. */
export function forwardPath(segments: string[], method: string): string | null {
  if (!segments.length || segments.some((s) => !s || s === "." || s === ".." || s.length > 300)) return null;
  const path = segments.map((s) => encodeURIComponent(s)).join("/");
  const route = ROUTES.find(([re]) => re.test(path));
  return route && route[1] === method ? path : null;
}

/** Query keys passed through, each with its longest value (a search text may be a sentence). */
const QUERY_KEYS = new Map([["before", 40], ["limit", 40], ["since", 40], ["q", 200], ["thread", 300]]);

/** Forwards one request. `stream` keeps the body streaming (SSE). */
export async function forward(req: Request, path: string): Promise<Response> {
  const token = backendToken();
  if (!token) return Response.json({ error: "AETHERIS_APP_TOKEN is not set on the web server" }, { status: 503 });
  const inUrl = new URL(req.url);
  const out = new URL(`${backendUrl()}/app/v1/${path}`);
  for (const [k, v] of inUrl.searchParams) {
    const max = QUERY_KEYS.get(k);
    if (max) out.searchParams.set(k, v.slice(0, max));
  }
  const isStream = path === "stream";
  // EventSource reconnects send Last-Event-ID: resume exactly from there.
  const last = req.headers.get("last-event-id");
  if (isStream && last && /^\d+$/.test(last)) out.searchParams.set("since", last);
  const headers: Record<string, string> = { authorization: `Bearer ${token}` };
  let body: string | ArrayBuffer | undefined;
  if (req.method === "POST" && path === "attachments") {
    const type = (req.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
    if (!IMAGE_TYPES.has(type)) return Response.json({ error: "only PNG, JPEG, WebP or GIF images" }, { status: 415 });
    if (Number(req.headers.get("content-length") ?? 0) > MAX_UPLOAD) return Response.json({ error: "image too large (10 MB at most)" }, { status: 413 });
    body = await req.arrayBuffer();
    if (body.byteLength > MAX_UPLOAD) return Response.json({ error: "image too large (10 MB at most)" }, { status: 413 });
    headers["content-type"] = type;
    const name = req.headers.get("x-filename");
    if (name) headers["x-filename"] = encodeURIComponent(decodeURIComponentSafe(name)).slice(0, 300);
  } else if (req.method === "POST") {
    body = await req.text();
    if (body.length > 256_000) return Response.json({ error: "too large" }, { status: 413 });
    headers["content-type"] = "application/json";
  }
  let res: Response;
  try {
    res = await fetch(out, { method: req.method, headers, body, signal: req.signal, cache: "no-store" });
  } catch {
    return Response.json({ error: "backend unreachable" }, { status: 502 });
  }
  const type = res.headers.get("content-type") ?? "application/json";
  if (isStream && res.ok) {
    return new Response(res.body, {
      status: 200,
      headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache, no-transform", connection: "keep-alive", "x-accel-buffering": "no" },
    });
  }
  if (path.startsWith("attachments/") && res.ok) {
    // Immutable by id; private (only the owner's browser caches it). nosniff: served as the stored type only.
    return new Response(res.body, {
      status: 200,
      headers: { "content-type": IMAGE_TYPES.has(type.split(";")[0]) ? type : "application/octet-stream", "cache-control": "private, max-age=31536000, immutable", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; sandbox" },
    });
  }
  return new Response(res.body, { status: res.status, headers: { "content-type": type, "cache-control": "no-store" } });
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
