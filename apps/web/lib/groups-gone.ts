// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { NextResponse } from "next/server";

/**
 * /api/groups/* (owner) and /api/g/groups/* (guests and their AIs) since groups and rooms were removed (2026-12-24):
 * 410 for every method, pointing at /api/guests, so an old client learns why instead of getting a 404.
 */
export const GROUPS_GONE = { error: "groups and rooms were removed: guests talk to agents in their own threads", see: "/api/guests" };
export const groupsGone = () => NextResponse.json(GROUPS_GONE, { status: 410, headers: { "cache-control": "no-store" } });
