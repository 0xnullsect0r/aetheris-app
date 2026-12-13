// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (the Aethero General Public License)
import type { Metadata } from "next";
import { Section } from "@/vendor/brand/components/parts";

export const metadata: Metadata = { title: "Terms", description: "The terms of the Aetheris app and this site." };

export default function TermsPage() {
  return (
    <div className="wrap py-12">
      <h1 className="h2">Terms</h1>
      <Section label="The software" id="software">
        <div className="reading rich">
          <p>
            Aetheris and its app are free software under the Aethero General Public License, which is the GNU Affero General Public License, version 3 or later.
            They come with no warranty. The licence&apos;s full text is in each repository.
          </p>
          <p>
            Aetheris acts on your machines on your instructions: give its workers only the access you want them to have, and keep your own backups.
          </p>
        </div>
      </Section>
      <Section label="The test" id="test">
        <div className="reading rich">
          <p>Test builds can break. Leave the test at any time from Google Play or from the link in any of our mails.</p>
        </div>
      </Section>
    </div>
  );
}
