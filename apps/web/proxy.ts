// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE, verifySession } from "@/lib/jwt";

/**
 * The gate. Every page and API route needs the owner's session cookie, except the signed-out
 * pages, /api/auth/* and /api/device/* (whose handlers enforce their own rules), and the public
 * site pages when this instance is also the project's website (AETHERIS_SITE=true).
 *
 * /api/a/* and /api/settings take a paired phone's Bearer token instead of a cookie; the handler
 * checks it (lib/auth.ts requireCaller). So do the owner-admin routes (/api/devices, /api/guests, /api/folders,
 * /api/audit, /api/owner/*), which need a device with the `admin` scope (lib/auth.ts requireAdmin). Whether the cookie's epoch is still current is checked
 * in the handlers and pages (that needs the database).
 *
 * Guests' API (/api/g/*) and pages (/g, /invite/*) check the guest's own session (lib/guests.ts) or agent token.
 *
 * Every response gets a per-request nonce CSP; cookie-authenticated writes must be same-origin.
 */
const OPEN_PREFIXES = ["/api/auth/", "/api/device/"];
const OPEN_EXACT = new Set([
  "/api/health", "/api/instance", "/.well-known/webauthn", "/manifest.webmanifest", "/icon.svg", "/mark.svg", "/favicon.ico",
  "/icon-192.png", "/icon-512.png", "/icon-maskable-512.png", "/apple-touch-icon.png", "/robots.txt",
]);
const SIGNED_OUT_PAGES = new Set(["/login", "/setup"]);
const SITE_PAGES = new Set(["/", "/privacy", "/terms", "/test", "/app", "/self-host", "/delete-data"]);
const TOKEN_PREFIXES = ["/api/a/", "/api/settings", "/api/devices", "/api/guests", "/api/folders", "/api/audit", "/api/owner/"];

const isSite = () => process.env.AETHERIS_SITE === "true";

function csp(nonce: string): string {
  const dev = process.env.NODE_ENV !== "production";
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "media-src 'self' blob:",
    "font-src 'self'",
    "connect-src 'self'",
    "worker-src 'self'",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}

function crossSiteWrite(req: NextRequest): boolean {
  if (req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS") return false;
  const origin = req.headers.get("origin");
  if (!origin) return false;
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  try {
    return new URL(origin).host !== host;
  } catch {
    return true;
  }
}

export async function proxy(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  const nonce = btoa(crypto.randomUUID());
  const policy = csp(nonce);
  const pass = () => {
    const headers = new Headers(req.headers);
    headers.set("x-nonce", nonce);
    headers.set("x-ae-path", pathname);
    headers.set("content-security-policy", policy);
    const res = NextResponse.next({ request: { headers } });
    res.headers.set("content-security-policy", policy);
    return res;
  };
  // Same-host redirect (the path is ours; the host is whatever the client asked for).
  const to = (path: string) => NextResponse.redirect(new URL(path, req.nextUrl), 307);
  const refused = () => NextResponse.json({ error: "cross-site request refused" }, { status: 403 });
  const isApi = pathname.startsWith("/api/");

  if (OPEN_EXACT.has(pathname) || pathname.startsWith("/screens/")) return pass();
  if (pathname === "/api/testers") return isSite() ? (crossSiteWrite(req) ? refused() : pass()) : NextResponse.json({ error: "not found" }, { status: 404 });
  if (OPEN_PREFIXES.some((p) => pathname.startsWith(p))) return pathname.startsWith("/api/auth/") && crossSiteWrite(req) ? refused() : pass();
  // Guests (docs/guests.md): their API checks the guest cookie or an agent token itself (never the owner's session);
  // their pages check the guest session. Cookie writes must be same-origin like every other.
  if (pathname.startsWith("/api/g/")) return !req.headers.get("authorization")?.startsWith("Bearer ") && crossSiteWrite(req) ? refused() : pass();
  if (pathname === "/g" || pathname.startsWith("/g/") || pathname.startsWith("/invite/")) return pass();
  if (SIGNED_OUT_PAGES.has(pathname)) return pass();
  if (isSite() && SITE_PAGES.has(pathname)) return pass();
  // A phone's Bearer token: the handler checks it, no cookie involved (and no CSRF exposure).
  if (TOKEN_PREFIXES.some((p) => pathname.startsWith(p)) && req.headers.get("authorization")?.startsWith("Bearer ")) return pass();

  const session = await verifySession(req.cookies.get(SESSION_COOKIE)?.value);
  if (!session) {
    if (isApi) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
    return to(pathname === "/" ? "/login" : `/login?${new URLSearchParams({ next: pathname + search })}`);
  }
  if (isApi && crossSiteWrite(req)) return refused();
  return pass();
}

export const config = {
  matcher: ["/((?!_next/static|_next/image).*)"],
};
