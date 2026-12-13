// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
/** The Aetheris mark (nullsector-brand logos/aetheris/mark.svg), drawn in the accent pair and bone. */
export function Mark({ size = 24, title }: { size?: number; title?: string }) {
  return (
    <svg viewBox="0 0 32 32" width={size} height={size} role={title ? "img" : undefined} aria-hidden={title ? undefined : true} aria-label={title}>
      <path d="M4.5,26 L15.5,6 L19.25,6 L18.012,11.5 L10,26Z" style={{ fill: "var(--accent)" }} />
      <path d="M19.25,6 L23,6 L25,26 L19.5,26 L18.012,11.5Z" style={{ fill: "var(--accent-bright)" }} />
      <path d="M14.148,18.5 L18.727,18.5 L19.09,22 L12.21,22Z" style={{ fill: "var(--bone)" }} />
    </svg>
  );
}
