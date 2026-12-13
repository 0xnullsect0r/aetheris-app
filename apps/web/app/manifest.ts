// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Aetheris",
    short_name: "Aetheris",
    start_url: "/chat",
    display: "standalone",
    background_color: "#070907", // brand-allow: manifest needs a literal (the --ink ground)
    theme_color: "#070907", // brand-allow: manifest needs a literal (the --ink ground)
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
