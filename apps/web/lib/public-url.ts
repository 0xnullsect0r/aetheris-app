// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

/**
 * The instance's canonical address (PUBLIC_URL), never the request's Host header. In development
 * without PUBLIC_URL, the request's own origin is used so `pnpm dev` works on localhost.
 */
export function configuredPublicUrl(): string | null {
  const v = process.env.PUBLIC_URL?.trim().replace(/\/+$/, "");
  if (!v) return null;
  try {
    const u = new URL(v);
    return u.protocol === "https:" || u.protocol === "http:" ? u.origin : null;
  } catch {
    return null;
  }
}

export function publicUrl(req?: Request): string {
  const c = configuredPublicUrl();
  if (c) return c;
  if (process.env.NODE_ENV === "production") throw new Error("PUBLIC_URL must be set");
  if (req) return new URL(req.url).origin;
  return "http://localhost:3000";
}

/** The instance's display name (INSTANCE_NAME, default "Aetheris"). */
export const instanceName = () => process.env.INSTANCE_NAME?.trim() || "Aetheris";
export const version = () => process.env.AETHERIS_VERSION || "dev";
