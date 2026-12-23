// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

/**
 * Where the owner is writing from, sent with every message (docs/protocol.md, "Surfaces"). The orchestrator shows
 * it in its "where:" line and stores it with the message.
 */
export const SURFACES = ["desktop-web", "mobile-web", "mobile-app", "desktop-sidebar", "desktop-app", "launcher-search", "launcher-chat", "voice-assistant"] as const;
export type Surface = (typeof SURFACES)[number];

/** Narrower than this is a phone-sized window, whatever the device says. */
export const MOBILE_MAX_WIDTH = 768;

/**
 * The web app's surface: "mobile-web" on a phone or tablet browser (User-Agent Client Hints `mobile`, or a mobile
 * UA string) or in a phone-sized window; "desktop-web" otherwise. Pure, so it can be tested; see webSurface().
 */
export function surfaceFor(o: { mobileHint?: boolean | null; userAgent?: string; width?: number }): Surface {
  if (o.mobileHint === true) return "mobile-web";
  if (o.userAgent && /Android|iPhone|iPad|iPod|Mobile|Silk|Kindle|Opera Mini|IEMobile/i.test(o.userAgent)) return "mobile-web";
  if (typeof o.width === "number" && o.width > 0 && o.width < MOBILE_MAX_WIDTH) return "mobile-web";
  return "desktop-web";
}

/** In the browser: this tab's surface right now. */
export function webSurface(): Surface {
  if (typeof window === "undefined") return "desktop-web";
  const nav = navigator as Navigator & { userAgentData?: { mobile?: boolean } };
  return surfaceFor({ mobileHint: nav.userAgentData?.mobile ?? null, userAgent: nav.userAgent, width: window.innerWidth });
}

/**
 * The body of POST threads/{id}/messages (docs/protocol.md, "Writing" and "Surfaces"). Every web send path (a new
 * message, Retry, Resend, "Ask Aetheris", slash commands, dictated text) builds it here, so each carries `surface`.
 */
export function messageBody(o: { text: string; clientId: string; surface: Surface; to?: "worker" | "aetheris"; attachments?: { id: string }[] }) {
  return {
    text: o.text,
    client_id: o.clientId,
    surface: o.surface,
    ...(o.to ? { to: o.to } : {}),
    ...(o.attachments?.length ? { attachments: o.attachments.map((a) => a.id) } : {}),
  };
}
