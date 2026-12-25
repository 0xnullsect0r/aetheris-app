// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { groupsGone } from "@/lib/groups-gone";

export const dynamic = "force-dynamic";

/** Groups and rooms were removed: 410 for every method and path (lib/groups-gone.ts). */
export const GET = groupsGone;
export const POST = groupsGone;
export const PUT = groupsGone;
export const PATCH = groupsGone;
export const DELETE = groupsGone;
export const HEAD = groupsGone;
export const OPTIONS = groupsGone;
