// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import Link from "next/link";
import { BackIcon } from "@/components/icons";
import { Settings } from "@/components/settings/Settings";
import { pageOwner } from "@/lib/auth";
import { backendJson } from "@/lib/backend";
import { listDevicesWithPresence } from "@/lib/devices";
import { getSettings } from "@/lib/db";
import { recoveryLeft, totpOn } from "@/lib/owner";
import { listPasskeys } from "@/lib/passkeys";
import { instanceName, publicUrl, version } from "@/lib/public-url";

export const metadata = { title: "Settings" };

export default async function SettingsPage() {
  const owner = await pageOwner();
  const info = await backendJson<{ name?: string; version?: string; voice?: { tts?: boolean; provider?: string }; discord?: boolean }>("info");
  return (
    <main className="page">
      <Link className="icon-btn mb-6" href="/chat" data-variant="ghost"><BackIcon /> Chat</Link>
      <p className="eyebrow">{instanceName()}</p>
      <h1 className="h2 mb-6">Settings</h1>
      <Settings
        owner={{ name: owner.name }}
        totp={totpOn()}
        passkeys={listPasskeys()}
        recoveryLeft={recoveryLeft()}
        devices={listDevicesWithPresence()}
        settings={getSettings()}
        instance={{ url: publicUrl(), version: version(), backend: info ? { version: info.version ?? "?", tts: !!info.voice?.tts, provider: info.voice?.provider ?? "", discord: !!info.discord } : null }}
      />
    </main>
  );
}
