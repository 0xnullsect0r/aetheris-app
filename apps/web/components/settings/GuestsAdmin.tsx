// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
"use client";

import { startAuthentication } from "@simplewebauthn/browser";
import { useState } from "react";
import { postJson } from "@/components/api";
import { passkeyError } from "@/components/passkey-client";

/**
 * Settings → Guests (docs/guests.md): each guest, the agents granted to them (they talk to each in its own thread),
 * whether they see an agent's whole conversation, rules, permissions, and their AI's tokens.
 */

type Mode = "allow" | "ask" | "deny";
type Perms = Record<string, Partial<Record<string, Mode>>>;
interface Grant { project: string; rules: string; full_history: boolean }
interface Token { id: number; name: string; status: string; agents: string[] | null; last_used: number | null; expires_at: number | null }
interface Guest {
  id: number;
  name: string;
  email: string | null;
  status: string;
  last_seen: number | null;
  has_password: boolean;
  passkeys: number;
  agents: Grant[];
  rules: string;
  permissions: Perms;
  addresses: { id: string; kind: string; name: string }[];
  invite: { expires_at: number } | null;
  tokens: Token[];
  sync: { ok: boolean; at: number; error?: string; pending?: boolean; clash?: boolean } | null;
}
export interface AdminState {
  guests: Guest[];
  projects: { project: string; title: string; archived: boolean }[];
  actions: string[];
  builtin: Record<string, Mode>;
  /** The orchestrator's guests API: "pending" until it is updated (older than 2026-12-24), "down" when unreachable. */
  backend: "ok" | "pending" | "down";
}

const when = (ts: number | null) => (ts ? new Date(ts * 1000).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "never");
const ACTION_HINT: Record<string, string> = {
  answer: "read the repo, explain, answer",
  edit: "change files, commit on a branch",
  push: "push, open PRs, merge",
  deploy: "releases, deploys, servers",
  outward: "contact anyone, publish, email",
  spend: "anything that costs money",
  new_work: "start new work, wake a paused agent",
};

function Section({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <section className="section mb-10">
      <div className="label-rule"><span className="label-rule__text">{label}</span><span className="label-rule__line" /></div>
      <div className="mt-2 flex flex-col gap-4">{children}</div>
    </section>
  );
}

export function GuestsAdmin({ initial }: { initial: AdminState }) {
  const [s, setS] = useState(initial);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [secret, setSecret] = useState<{ title: string; value: string } | null>(null);
  const [pw, setPw] = useState<{ open: boolean; password: string; code: string; retry?: () => void }>({ open: false, password: "", code: "" });

  /** Sends an admin change; a 403 {reauth} first confirms it's the owner (passkey, or password), then retries once. */
  async function act(url: string, body: Record<string, unknown>, done?: string, again = true): Promise<Record<string, unknown> | null> {
    setBusy(true);
    setErr("");
    setMsg("");
    const r = await postJson(url, body);
    setBusy(false);
    if (r.status === 403 && r.data.reauth && again) {
      const ok = await confirmIdentity(() => act(url, body, done, false));
      return ok ? act(url, body, done, false) : null;
    }
    if (!r.ok) {
      setErr(String(r.data.error ?? "That didn't work."));
      return null;
    }
    if (r.data.state) setS(r.data.state as AdminState);
    if (done) setMsg(r.data.synced === false ? `${done} (saved; not yet on the orchestrator: see the guest's status)` : done);
    return r.data;
  }

  async function confirmIdentity(retry: () => void): Promise<boolean> {
    const o = await postJson("/api/reauth", { step: "options" });
    if (!o.ok) {
      setErr(String(o.data.error ?? "Couldn't confirm."));
      return false;
    }
    if (o.data.password) {
      setPw({ open: true, password: "", code: "", retry });
      return false;
    }
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const response = await startAuthentication({ optionsJSON: o.data.options as any });
      const c = await postJson("/api/reauth", { step: "confirm", response });
      if (!c.ok) setErr(String(c.data.error ?? "That didn't work."));
      return c.ok;
    } catch (e) {
      setErr(passkeyError(e));
      return false;
    }
  }

  async function confirmPassword(e: React.FormEvent) {
    e.preventDefault();
    const c = await postJson("/api/reauth", { step: "confirm", password: pw.password, code: pw.code || undefined });
    if (!c.ok) return setErr(String(c.data.error ?? "That didn't work."));
    const retry = pw.retry;
    setPw({ open: false, password: "", code: "" });
    retry?.();
  }

  const U = (body: Record<string, unknown>, done?: string) => act("/api/guests", body, done);

  return (
    <div>
      {s.backend !== "ok" ? (
        <div className="card mb-6" role="status" data-testid="backend-pending">
          <p className="font-bold">{s.backend === "pending" ? "Backend update pending" : "The orchestrator can't be reached"}</p>
          <p className="text-paper text-sm">{s.backend === "pending"
            ? "The orchestrator doesn't have the guests API yet (it still has group rooms). Changes are saved here and sent once it is updated; Sync all sends them again."
            : "Changes are saved here and sent when it's back; Sync all sends them again."}</p>
          <button type="button" className="btn btn-secondary self-start mt-2" disabled={busy} onClick={() => U({ action: "sync" }, "Sent")}>Sync all</button>
        </div>
      ) : null}
      {msg ? <p className="ok-text mb-4" role="status">{msg}</p> : null}
      {err ? <p className="err mb-4" role="alert">{err}</p> : null}
      {pw.open ? (
        <form className="form card mb-6" onSubmit={confirmPassword}>
          <p>Confirm it&apos;s you to make this change.</p>
          <input className="field-input" type="password" autoComplete="current-password" placeholder="Your password" aria-label="Your password" value={pw.password} onChange={(e) => setPw({ ...pw, password: e.target.value })} />
          <input className="field-input mono" inputMode="numeric" placeholder="Authenticator code (if you use one)" aria-label="Authenticator code" value={pw.code} onChange={(e) => setPw({ ...pw, code: e.target.value })} />
          <div className="flex gap-2"><button className="btn btn-primary">Confirm</button><button type="button" className="btn btn-secondary" onClick={() => setPw({ open: false, password: "", code: "" })}>Cancel</button></div>
        </form>
      ) : null}
      {secret ? (
        <div className="card mb-6 flex flex-col gap-2" role="status">
          <p className="font-bold">{secret.title}</p>
          <p className="text-paper text-sm">Shown only now. Copy it and send it yourself; Aetheris never sends it.</p>
          <code className="mono break-all select-all" data-testid="secret">{secret.value}</code>
          <div className="flex gap-2">
            <button type="button" className="btn btn-secondary" onClick={() => navigator.clipboard?.writeText(secret.value)}>Copy</button>
            <button type="button" className="btn btn-secondary" onClick={() => setSecret(null)}>Done</button>
          </div>
        </div>
      ) : null}

      <Section label="Guests">
        <NewGuest busy={busy} projects={s.projects} onCreate={async (name, email, agents) => {
          const r = await U({ action: "create", name, email: email || undefined, agents }, `${name} added`);
          const inv = r?.invite as { url: string } | undefined;
          if (inv) setSecret({ title: `Invite link for ${name} (single use, 7 days)`, value: inv.url });
        }} />
        {s.guests.length === 0 ? <p className="text-paper">No guests yet. A guest talks to the agents you grant them, each in its own thread.</p> : null}
        {s.guests.map((g) => (
          <GuestCard key={g.id} g={g} projects={s.projects} actions={s.actions} builtin={s.builtin} busy={busy} U={U} onSecret={setSecret} />
        ))}
      </Section>
    </div>
  );
}

function AgentPicker({ chosen, projects, busy, onChange }: { chosen: string[]; projects: AdminState["projects"]; busy: boolean; onChange: (next: string[]) => void }) {
  const [extra, setExtra] = useState("");
  const known = new Map(projects.map((p) => [p.project, p]));
  const choices = [...new Set([...projects.filter((p) => !p.archived).map((p) => p.project), ...chosen])];
  return (
    <div>
      <div className="flex flex-wrap gap-2">
        {choices.map((p) => (
          <label key={p} className="chip-check">
            <input type="checkbox" checked={chosen.includes(p)} disabled={busy} onChange={() => onChange(chosen.includes(p) ? chosen.filter((x) => x !== p) : [...chosen, p])} />
            <span>{known.get(p)?.title ?? p}{known.has(p) ? "" : " (not set up yet)"}</span>
          </label>
        ))}
      </div>
      <div className="flex gap-2 mt-2">
        <input className="field-input flex-1 mono" placeholder="Add by project key" aria-label="Project key" value={extra} onChange={(e) => setExtra(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); const k = extra.trim(); if (k) { onChange([...chosen, k]); setExtra(""); } } }} />
        <button type="button" className="btn btn-secondary" disabled={busy || !extra.trim()} onClick={() => { onChange([...chosen, extra.trim()]); setExtra(""); }}>Add</button>
      </div>
    </div>
  );
}

function NewGuest({ busy, projects, onCreate }: { busy: boolean; projects: AdminState["projects"]; onCreate: (name: string, email: string, agents: string[]) => void }) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [pick, setPick] = useState<string[]>([]);
  return (
    <form className="card flex flex-col gap-2" onSubmit={(e) => { e.preventDefault(); if (name.trim()) { onCreate(name.trim(), email.trim(), pick); setName(""); setEmail(""); setPick([]); } }}>
      <div className="flex flex-wrap gap-2">
        <input className="field-input flex-1 min-w-40" placeholder="Guest's name (their sender tag)" aria-label="Guest's name" value={name} onChange={(e) => setName(e.target.value)} />
        <input className="field-input flex-1 min-w-40" placeholder="Email (optional, for you)" aria-label="Email" value={email} onChange={(e) => setEmail(e.target.value)} />
      </div>
      <p className="field__label">Agents they may talk to</p>
      <AgentPicker chosen={pick} projects={projects} busy={busy} onChange={setPick} />
      <button className="btn btn-primary self-start" disabled={busy || !name.trim()}>Add guest and make an invite link</button>
    </form>
  );
}

function GuestCard({ g, projects, actions, builtin, busy, U, onSecret }: { g: Guest; projects: AdminState["projects"]; actions: string[]; builtin: Record<string, Mode>; busy: boolean; U: (b: Record<string, unknown>, done?: string) => Promise<Record<string, unknown> | null>; onSecret: (s: { title: string; value: string }) => void }) {
  const [tokName, setTokName] = useState(`${g.name}'s Claude`);
  const [tokAll, setTokAll] = useState(true);
  const [tokAgents, setTokAgents] = useState<string[]>([]);
  const [ttl, setTtl] = useState("");
  const [rules, setRules] = useState(g.rules);
  const title = (p: string) => projects.find((x) => x.project === p)?.title ?? p;
  const granted = g.agents.map((a) => a.project);
  return (
    <div className="card flex flex-col gap-3" data-guest={g.id}>
      <div className="flex flex-wrap gap-2 items-baseline">
        <span className="font-bold">{g.name}</span>
        <span className={g.status === "active" ? "text-paper text-sm" : "err text-sm"}>{g.status}</span>
        <span className="text-paper text-sm">last seen {when(g.last_seen)} · {g.passkeys} passkey{g.passkeys === 1 ? "" : "s"}{g.has_password ? " · password" : ""}{g.email ? ` · ${g.email}` : ""}</span>
      </div>
      <p className="text-paper text-sm">Addresses (an agent pings them in its own thread: <span className="mono whitespace-nowrap">To: {g.addresses.map((a) => a.id).join(", ")}</span>): {g.addresses.map((a, i) => <span key={a.id} className="whitespace-nowrap">{i ? " · " : ""}<span className="mono">{a.id}</span> → {a.name}</span>)}</p>
      <div>
        <p className="field__label">Agents ({granted.length})</p>
        <AgentPicker chosen={granted} projects={projects} busy={busy || g.status === "revoked"} onChange={(next) => U({ action: "agents", id: g.id, projects: next }, "Agents saved")} />
      </div>
      {g.agents.length ? (
        <div className="flex flex-col gap-2">
          {g.agents.map((a) => <GrantRow key={a.project} g={g} a={a} title={title(a.project)} busy={busy} U={U} />)}
        </div>
      ) : null}
      <label className="field">
        <span className="field__label">Rules for {g.name} (all their conversations; your global rules apply too)</span>
        <textarea className="field-input" rows={3} value={rules} onChange={(e) => setRules(e.target.value)} />
      </label>
      <button type="button" className="btn btn-secondary self-start" disabled={busy || rules === g.rules} onClick={() => U({ action: "rules", id: g.id, rules }, "Rules saved")}>Save rules</button>
      <div className="flex flex-wrap gap-2 items-center">
        <button type="button" className="btn btn-secondary" disabled={busy} onClick={async () => {
          const r = await U({ action: "invite", id: g.id }, "New invite link made");
          const inv = r?.invite as { url: string } | undefined;
          if (inv) onSecret({ title: `Invite link for ${g.name} (single use, 7 days; signing in with it resets their passkeys and password)`, value: inv.url });
        }}>{g.invite ? "Re-issue invite link" : "Make an invite link"}</button>
        {g.invite ? <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => U({ action: "revoke-invite", id: g.id }, "Invite link revoked")}>Revoke invite link</button> : null}
        {g.status === "active" ? <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => U({ action: "suspend", id: g.id }, `${g.name} suspended`)}>Suspend</button> : null}
        {g.status === "suspended" ? <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => U({ action: "reactivate", id: g.id }, `${g.name} reactivated`)}>Reactivate</button> : null}
        {g.status !== "revoked" ? <button type="button" className="btn btn-danger" disabled={busy} onClick={() => { if (confirm(`Revoke ${g.name}? Signed out everywhere; passkeys, password, invites, agents and agent tokens removed. What they wrote stays in the agents' threads.`)) U({ action: "revoke", id: g.id }, `${g.name} revoked`); }}>Revoke</button> : null}
      </div>
      {g.invite ? <p className="text-paper text-sm">An invite link is open until {when(g.invite.expires_at)}.</p> : null}
      <div className="flex flex-col gap-2">
        <p className="field__label">Agent tokens (their own AI, through the MCP server: docs/guest-agent.md)</p>
        {g.tokens.map((t) => (
          <div key={t.id} className="flex flex-wrap gap-2 items-center text-sm" data-token={t.id}>
            <span className="font-bold">{t.name}</span>
            <span className={t.status === "active" ? "text-paper" : "err"}>{t.status}</span>
            <span className="text-paper">{t.agents == null ? "all their agents" : t.agents.map(title).join(", ") || "no agents"} · last used {when(t.last_used)}{t.expires_at ? ` · expires ${when(t.expires_at)}` : ""}</span>
            {t.status === "active" ? <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => U({ action: "token-revoke", token: t.id }, "Token revoked")}>Revoke</button> : null}
          </div>
        ))}
        {g.status === "active" && granted.length ? (
          <form className="flex flex-wrap gap-2 items-center" onSubmit={async (e) => {
            e.preventDefault();
            const r = await U({ action: "token-create", id: g.id, name: tokName, agents: tokAll ? null : tokAgents.filter((x) => granted.includes(x)), ttlDays: ttl ? Number(ttl) : null }, "Token made");
            if (r?.token) onSecret({ title: `Agent token "${tokName}" (send it to ${g.name} for their AI's MCP settings)`, value: String(r.token) });
          }}>
            <input className="field-input" aria-label="Token name" value={tokName} onChange={(e) => setTokName(e.target.value)} />
            <label className="chip-check"><input type="checkbox" checked={tokAll} onChange={() => setTokAll(!tokAll)} /><span>All their agents</span></label>
            {!tokAll ? granted.map((x) => (
              <label key={x} className="chip-check">
                <input type="checkbox" checked={tokAgents.includes(x)} onChange={() => setTokAgents(tokAgents.includes(x) ? tokAgents.filter((y) => y !== x) : [...tokAgents, x])} />
                <span>{title(x)}</span>
              </label>
            )) : null}
            <input className="field-input w-40" inputMode="numeric" placeholder="Expires in days" title="Leave blank: it doesn't expire" aria-label="Expires after days" value={ttl} onChange={(e) => setTtl(e.target.value.replace(/\D/g, ""))} />
            <button className="btn btn-secondary" disabled={busy || !tokName.trim() || (!tokAll && !tokAgents.some((x) => granted.includes(x)))}>Add agent token</button>
          </form>
        ) : null}
      </div>
      <Matrix g={g} title={title} actions={actions} builtin={builtin} busy={busy} onSet={(subject, perm, mode) => U({ action: "permission", id: g.id, subject, perm, mode }, "Saved")} />
      <div className="flex flex-wrap gap-2 items-center text-sm">
        {g.sync ? (g.sync.ok ? <span className="text-paper">Sent to the orchestrator {when(g.sync.at)}</span>
          : g.sync.clash ? <span className="err" role="alert">Address taken: the orchestrator already gives {g.addresses.map((a) => a.id).join(" / ")} to another guest ({g.sync.error?.replace(/^address clash: /, "").replace(/;.*$/, "")}). Rename one of them so their addresses differ, or Sync the other one first, then Sync.</span>
          : <span className={g.sync.pending ? "text-paper" : "err"}>Not sent to the orchestrator: {g.sync.error}</span>) : <span className="text-paper">Not sent yet</span>}
        <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => U({ action: "sync", id: g.id }, "Sent")}>Sync</button>
      </div>
    </div>
  );
}

function GrantRow({ g, a, title, busy, U }: { g: Guest; a: Grant; title: string; busy: boolean; U: (b: Record<string, unknown>, done?: string) => Promise<unknown> }) {
  const [rules, setRules] = useState(a.rules);
  return (
    <details className="text-sm" data-grant={a.project}>
      <summary><span className="font-bold">{title}</span> <span className="mono text-paper">{a.project}</span> · {a.full_history ? "sees the whole conversation" : "sees only their own exchanges"}{a.rules.trim() ? " · own rules" : ""}</summary>
      <div className="flex flex-col gap-2 mt-2">
        <label className="chip-check self-start">
          <input type="checkbox" checked={a.full_history} disabled={busy} onChange={() => U({ action: "history", id: g.id, project: a.project, full: !a.full_history }, "Saved")} />
          <span>{g.name} sees {title}&apos;s whole conversation (yours too), not only their own exchanges</span>
        </label>
        <label className="field">
          <span className="field__label">Rules for {g.name} with {title} only</span>
          <textarea className="field-input" rows={2} value={rules} onChange={(e) => setRules(e.target.value)} />
        </label>
        <button type="button" className="btn btn-secondary self-start" disabled={busy || rules === a.rules} onClick={() => U({ action: "agent-rules", id: g.id, project: a.project, rules }, "Rules saved")}>Save rules</button>
      </div>
    </details>
  );
}

function Matrix({ g, title, actions, builtin, busy, onSet }: { g: Guest; title: (p: string) => string; actions: string[]; builtin: Record<string, Mode>; busy: boolean; onSet: (subject: string, perm: string, mode: Mode | null) => void }) {
  const cols = [
    { subject: "default", label: `${g.name} (default)` },
    ...g.agents.map((a) => ({ subject: `agent:${a.project}`, label: title(a.project) })),
    ...g.tokens.filter((t) => t.status === "active").map((t) => ({ subject: `token:${t.id}`, label: `${t.name} (only stricter)` })),
  ];
  const base = (a: string): Mode => g.permissions.default?.[a] ?? builtin[a];
  const inherited = (subject: string, a: string): Mode => (subject === "default" ? builtin[a] : base(a));
  return (
    <details className="overflow-x-auto" data-matrix={g.id}>
      <summary className="field__label">Permissions: what {g.name}&apos;s requests may make an agent do (empty cells inherit; ask waits for your approval, deny is blocked)</summary>
      <table className="matrix mt-2">
        <thead>
          <tr><th scope="col">Action</th>{cols.map((c) => <th key={c.subject} scope="col">{c.label}</th>)}</tr>
        </thead>
        <tbody>
          {actions.map((a) => (
            <tr key={a}>
              <th scope="row"><span className="mono">{a}</span><span className="setting__hint">{ACTION_HINT[a]}</span></th>
              {cols.map((c) => {
                const v = g.permissions[c.subject]?.[a];
                return (
                  <td key={c.subject}>
                    <select className="field-input" aria-label={`${a} for ${c.label}`} value={v ?? ""} disabled={busy} onChange={(e) => onSet(c.subject, a, (e.target.value || null) as Mode | null)}>
                      <option value="">inherit ({inherited(c.subject, a)})</option>
                      <option value="allow">allow</option>
                      <option value="ask">ask</option>
                      <option value="deny">deny</option>
                    </select>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}
