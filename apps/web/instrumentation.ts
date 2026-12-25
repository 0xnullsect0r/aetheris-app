// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

/**
 * Server start-up: the push notifier follows the orchestrator's stream (lib/push.ts, docs/push.md), and guests'
 * snapshots go to the orchestrator if a migration asked for it (lib/grants.ts).
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  (await import("@/lib/grants")).startGuestSync();
  if (process.env.AETHERIS_PUSH === "off") return;
  const { startNotifier } = await import("@/lib/push");
  startNotifier();
}
