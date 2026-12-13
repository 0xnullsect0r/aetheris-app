// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import type { Metadata } from "next";
import { Section } from "@/vendor/brand/components/parts";

export const metadata: Metadata = { title: "Privacy", description: "What the Aetheris app and this site keep, and why." };

export default function PrivacyPage() {
  return (
    <div className="wrap py-12">
      <h1 className="h2">Privacy</h1>
      <Section label="The app" id="app">
        <div className="reading rich">
          <p>
            The Aetheris app connects only to the instance address you enter. It sends that instance your messages, your answers and the device name you pair
            with, and it receives your conversations from it. Nothing goes to us or to any third party: there is no analytics, no advertising and no crash
            reporting service in the app.
          </p>
          <p>
            On the phone the app keeps the instance address, its device token (in encrypted storage) and your settings. Unpairing in the app or in the
            instance&apos;s settings deletes the token; uninstalling deletes everything.
          </p>
          <p>
            The microphone is used only while you dictate, if you turned dictation on; the speech is turned into text by your phone&apos;s speech service. The
            camera is used only to scan a pairing code. Notifications show questions from your agents.
          </p>
        </div>
      </Section>
      <Section label="Your instance" id="instance">
        <div className="reading rich">
          <p>
            Each Aetheris instance is run by its owner on their own machines, and its data stays there. The orchestrator sends the conversation to Anthropic&apos;s
            API to answer it, and its workers use Claude Code, under Anthropic&apos;s terms; with voice on, reply text goes to the voice provider you chose.
          </p>
        </div>
      </Section>
      <Section label="This site" id="site">
        <div className="reading rich">
          <p>
            This site is its author&apos;s own instance. It sets a cookie only when its owner signs in. If you sign up for the test, your email address, the optional
            name and the Google account you give are kept by the shared tester system of aricummings.com to send the invite, until you leave the test. Write to
            contact@aricummings.com to have them deleted.
          </p>
        </div>
      </Section>
    </div>
  );
}
