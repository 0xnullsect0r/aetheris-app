// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import type { Metadata } from "next";

/** Guests' pages (docs/guests.md): their own home-screen app (start_url /g), nothing of the owner's. */
export const metadata: Metadata = {
  manifest: "/g/manifest.webmanifest",
  appleWebApp: { capable: true, title: "Aetheris agents", statusBarStyle: "black-translucent" },
};

export default function GuestLayout({ children }: { children: React.ReactNode }) {
  return <div className="g-shell">{children}</div>;
}
