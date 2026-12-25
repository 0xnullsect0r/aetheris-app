// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import type { Metadata } from "next";
import { APK_URL, PLAY_OPT_IN_URL, RELEASES_URL, TESTERS_GROUP_URL, WEAR_APK_URL } from "@/components/site/Frame";
import { signupConfigured } from "@/lib/testers";
import { ButtonLink, Section } from "@/vendor/brand/components/parts";
import { TesterForm } from "@/vendor/brand/components/tester-form";

export const metadata: Metadata = {
  title: "Join the Android test",
  description: "Sign up for the closed test of the Aetheris Android app on Google Play.",
};

// The sign-up relay is configured per server (lib/testers.ts): read it per request, not at build.
export const dynamic = "force-dynamic";

export default function TestPage() {
  const form = signupConfigured();
  return (
    <>
      <section className="wrap pt-12 sm:pt-20">
        <ul className="facts">
          <li>Android</li>
          <li>Closed test on Google Play</li>
          <li>Free</li>
        </ul>
        <h1 className="h1 mt-5 max-w-4xl text-balance">Join the Aetheris test</h1>
        <p className="reading mt-6 text-paper">
          The Aetheris app talks to your own Aetheris instance (see <a className="link" href="/#self-host">Run your own</a>). Google wants a new
          developer&apos;s app tested by at least 12 people for 14 days before it is on Google Play for everyone.
          {form ? " Leave your email, confirm it from the mail you get, and the invite with the Play link follows." : " Joining takes two taps."}
        </p>
      </section>
      {form ? (
        <Section label="Sign up" id="sign-up">
          <TesterForm project="aetheris" projectName="Aetheris" platforms={["android"]} action="/api/testers" />
        </Section>
      ) : (
        <Section label="Join" id="join">
          <ol className="reading grid gap-5 text-paper">
            <li className="grid gap-2">
              <span>1. Join the testers group with the Google account on your phone.</span>
              <span><ButtonLink href={TESTERS_GROUP_URL} external>Join the Aetheris testers group</ButtonLink></span>
            </li>
            <li className="grid gap-2">
              <span>2. Press Become a tester, then install Aetheris from Google Play. A watch with Wear OS gets it from the same page (Install on more devices).</span>
              <span><ButtonLink href={PLAY_OPT_IN_URL} kind="secondary" external>Open Google Play&apos;s testing page</ButtonLink></span>
            </li>
          </ol>
        </Section>
      )}
      <Section label={form ? "Or join by hand" : "Other ways"} id="by-hand">
        <div className="reading grid gap-3 text-paper">
          {form ? <p>
            Join the <a className="link" href={TESTERS_GROUP_URL} rel="noopener">Aetheris testers group</a> with the Google account on your phone, then press
            Become a tester on <a className="link" href={PLAY_OPT_IN_URL} rel="noopener">Google Play&apos;s testing page</a> and install it from there.
          </p> : null}
          <p>
            Not on Google Play? <a className="link" href={APK_URL} rel="noopener">Download the signed APK</a> (and{" "}
            <a className="link" href={WEAR_APK_URL} rel="noopener">the watch app</a>), or see the{" "}
            <a className="link" href={RELEASES_URL} rel="noopener">releases page</a> for checksums and older versions.
          </p>
        </div>
      </Section>
    </>
  );
}
