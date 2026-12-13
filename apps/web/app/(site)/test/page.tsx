// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import type { Metadata } from "next";
import { APK_URL, PLAY_OPT_IN_URL, TESTERS_GROUP_URL } from "@/components/site/Frame";
import { Section } from "@/vendor/brand/components/parts";
import { TesterForm } from "@/vendor/brand/components/tester-form";

export const metadata: Metadata = {
  title: "Join the Android test",
  description: "Sign up for the closed test of the Aetheris Android app on Google Play.",
};

export default function TestPage() {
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
          developer&apos;s app tested by at least 12 people for 14 days before it is on Google Play for everyone. Leave your email, confirm it from the mail
          you get, and the invite with the Play link follows.
        </p>
      </section>
      <Section label="Sign up" id="sign-up">
        <TesterForm project="aetheris" projectName="Aetheris" platforms={["android"]} action="/api/testers" />
      </Section>
      <Section label="Or join by hand" id="by-hand">
        <div className="reading grid gap-3 text-paper">
          <p>
            Join the <a className="link" href={TESTERS_GROUP_URL} rel="noopener">Aetheris testers group</a> with the Google account on your phone, then press
            Become a tester on <a className="link" href={PLAY_OPT_IN_URL} rel="noopener">Google Play&apos;s testing page</a> and install it from there.
          </p>
          <p>
            Not on Google Play? The signed APK is on the <a className="link" href={APK_URL} rel="noopener">releases page</a>.
          </p>
        </div>
      </Section>
    </>
  );
}
