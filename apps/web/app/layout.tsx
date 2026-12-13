// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import { configuredPublicUrl, instanceName } from "@/lib/public-url";
import "./globals.css";

export async function generateMetadata(): Promise<Metadata> {
  const base = configuredPublicUrl();
  const p = (await headers()).get("x-ae-path");
  const path = p && p.startsWith("/") && !p.startsWith("//") ? p : null;
  const site = process.env.AETHERIS_SITE === "true";
  return {
    title: { default: instanceName(), template: `%s · ${instanceName()}` },
    description: "Aetheris, a personal orchestrator that hands real work to coding agents. Open source.",
    robots: site ? { index: true, follow: true } : { index: false, follow: false },
    icons: { icon: [{ url: "/icon.svg", type: "image/svg+xml" }, { url: "/favicon.ico", sizes: "48x48" }], apple: "/apple-touch-icon.png" },
    manifest: "/manifest.webmanifest",
    ...(base && path ? { alternates: { canonical: `${base}${path}` } } : {}),
  };
}

export const viewport: Viewport = {
  themeColor: "#070907", // brand-allow: the ground colour (--ink), which metadata can't take as a variable
  colorScheme: "dark",
  viewportFit: "cover",
};

export const dynamic = "force-dynamic";

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-project="aetheris" suppressHydrationWarning>
      <body className="min-h-dvh bg-ink text-bone" suppressHydrationWarning>
        {children}
      </body>
    </html>
  );
}
