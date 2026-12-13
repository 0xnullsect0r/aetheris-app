// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { notFound } from "next/navigation";
import { SiteFrame } from "@/components/site/Frame";
import { projects } from "@/lib/projects";

/** /test, /privacy, /terms: only when this instance is also the project's website. */
export default async function SiteLayout({ children }: { children: React.ReactNode }) {
  if (process.env.AETHERIS_SITE !== "true") notFound();
  return <SiteFrame projects={await projects()}>{children}</SiteFrame>;
}
