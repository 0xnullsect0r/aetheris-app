// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import type { ReactNode } from "react";
import { Mark } from "@/components/Mark";
import { CrossNav } from "@/vendor/brand/components/cross-nav";
import { Footer } from "@/vendor/brand/components/footer";
import type { ProjectEntry } from "@/vendor/brand/projects";

export const REPO_URL = "https://github.com/0xnullsect0r/aetheris";
export const APP_REPO_URL = "https://github.com/0xnullsect0r/aetheris-app";
/** Google Play closed test: its own testers group (anyone can join), then the opt-in page. */
export const TESTERS_GROUP_URL = "https://groups.google.com/g/aetheris-testers";
export const PLAY_OPT_IN_URL = "https://play.google.com/apps/testing/dev.nullsect0r.aetheris";
/** The newest signed APK itself (the release also attaches it under this fixed name), and the releases page. */
export const APK_URL = `${APP_REPO_URL}/releases/latest/download/Aetheris.apk`;
export const WEAR_APK_URL = `${APP_REPO_URL}/releases/latest/download/Aetheris-wear.apk`;
export const RELEASES_URL = `${APP_REPO_URL}/releases/latest`;

/**
 * The project website's frame (only when AETHERIS_SITE=true: this instance is also Aetheris's
 * site): the CrossNav of Ari's sites, Aetheris's header, the page, the shared footer.
 */
export function SiteFrame({ projects, children }: { projects: readonly ProjectEntry[]; children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col">
      <a href="#main" className="sr-only z-50 bg-accent px-3 py-2 font-mono text-sm font-semibold uppercase text-ink focus:not-sr-only focus:fixed focus:left-3 focus:top-3">
        Skip to content
      </a>
      <CrossNav current="aetheris" projects={projects} />
      <header className="site-header">
        <div className="wrap site-header__inner">
          <a href="/" className="site-header__name" aria-label="Aetheris home">
            <Mark size={22} /> Aetheris
          </a>
          <nav aria-label="Site" className="flex items-center gap-x-6">
            <a href="/test" className="nav-link hidden sm:flex">Android test</a>
            <a href={REPO_URL} className="nav-link hidden sm:flex" rel="noopener">Source</a>
            <a href="/login" className="nav-link">Sign in</a>
          </nav>
        </div>
      </header>
      <main id="main" className="flex-1">{children}</main>
      <Footer
        current="aetheris"
        projects={projects}
        year={new Date().getFullYear()}
        extra={
          <>
            <a className="nav-link" href="/test">Join the Android test</a>
            <a className="nav-link" href={REPO_URL} rel="noopener">Aetheris source</a>
            <a className="nav-link" href={APP_REPO_URL} rel="noopener">App source</a>
            <a className="nav-link" href="/privacy">Privacy</a>
            <a className="nav-link" href="/terms">Terms</a>
          </>
        }
        note="Aetheris is free software under the GNU Affero General Public License v3 (AGPL-3.0-or-later). Every instance is self-hosted; this site runs its author's own."
      />
    </div>
  );
}
