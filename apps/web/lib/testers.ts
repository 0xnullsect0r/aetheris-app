// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
/** The closed-test sign-up relay (app/api/testers): its token, and whether this server has one. */
import { readFileSync } from "node:fs";

export function testersToken(): string {
  const v = process.env.SITE_API_TOKEN?.trim();
  if (v) return v;
  const f = process.env.SITE_API_TOKEN_FILE?.trim();
  try {
    return f ? readFileSync(f, "utf8").trim() : "";
  } catch {
    return "";
  }
}

/** The /test form can work here: a project site with the relay's token. Else /test shows the by-hand steps only. */
export const signupConfigured = () => process.env.AETHERIS_SITE === "true" && !!testersToken();
