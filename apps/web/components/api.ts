// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
"use client";

/** JSON POST/PUT from the browser, same origin. Never throws: a network failure is a result too. */
export async function sendJson(url: string, body: unknown, method = "POST", timeoutMs?: number): Promise<{ ok: boolean; status: number; data: Record<string, unknown> }> {
  try {
    const r = await fetch(url, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body ?? {}), ...(timeoutMs ? { signal: AbortSignal.timeout(timeoutMs) } : {}) });
    const data = (await r.json().catch(() => ({}))) as Record<string, unknown>;
    return { ok: r.ok, status: r.status, data };
  } catch {
    return { ok: false, status: 0, data: { error: "Can't reach the server. Check your connection." } };
  }
}
export const postJson = (url: string, body?: unknown) => sendJson(url, body, "POST");

export async function getJson<T>(url: string): Promise<T | null> {
  try {
    const r = await fetch(url, { cache: "no-store" });
    if (r.status === 401) {
      location.href = `/login?next=${encodeURIComponent(location.pathname)}`;
      return null;
    }
    return r.ok ? ((await r.json()) as T) : null;
  } catch {
    return null;
  }
}
