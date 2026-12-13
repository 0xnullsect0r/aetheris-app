// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { Mark } from "@/components/Mark";

export function AuthFrame({ title, sub, children }: { title: string; sub?: string; children: React.ReactNode }) {
  return (
    <main className="auth">
      <div className="auth__card">
        <div className="auth__head">
          <Mark size={36} />
          <div>
            <p className="eyebrow">Aetheris</p>
            <h1 className="mono text-lg font-bold">{title}</h1>
            {sub ? <p className="text-paper text-sm">{sub}</p> : null}
          </div>
        </div>
        <div className="auth__body">{children}</div>
      </div>
    </main>
  );
}
