// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
"use client";

import { startAuthentication } from "@simplewebauthn/browser";
import { useState } from "react";
import { postJson } from "@/components/api";
import { passkeyError } from "@/components/passkey-client";

/** Settings → Guests & groups (docs/groups.md): groups, guests, their agent tokens, and permissions. */

type Mode = "allow" | "ask" | "deny";
type Perms = Record<string, Partial<Record<string, Mode>>>;
interface Group {
  id: string;
  name: string;
  rules: string;
  default_agent: string | null;
  parent_id: string | null;
  agents: string[];
  members: { id: number; name: string; status: string }[];
  permissions: Perms;
  sync: { ok: boolean; at: number; error?: string } | null;
}
interface Token { id: number; name: string; status: string; groups: string[]; last_used: number | null; expires_at: number | null }
interface Guest {
  id: number;
  name: string;
  email: string | null;
  status: string;
  last_seen: number | null;
  has_password: boolean;
  passkeys: number;
  groups: string[];
  invite: { expires_at: number } | null;
  tokens: Token[];
}
export interface AdminState {
  groups: Group[];
  guests: Guest[];
  projects: { project: string; title: string; archived: boolean }[];
  actions: string[];
  builtin: Record<string, Mode>;
  clashes: string[];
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
    if (done) setMsg(r.data.synced === false ? `${done} (not yet sent to the backend: see the group's status)` : done);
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

  const G = (body: Record<string, unknown>, done?: string) => act("/api/groups", body, done);
  const U = (body: Record<string, unknown>, done?: string) => act("/api/guests", body, done);

  return (
    <div>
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

      {s.clashes.length ? (
        <div className="card mb-6" role="alert">
          <p className="err font-bold">One agent can be in only one of a person&apos;s groups. Fix these by removing the agent from one group:</p>
          <ul className="text-sm">{s.clashes.map((c) => <li key={c}>{c}</li>)}</ul>
        </div>
      ) : null}
      <Section label="Groups">
        <NewGroup busy={busy} onCreate={(name) => G({ action: "create", name }, `Group ${name} created`)} />
        {s.groups.length === 0 ? <p className="text-paper">No groups yet. A group is a set of agents with one shared room.</p> : null}
        {s.groups.map((g) => (
          <GroupCard key={g.id} g={g} groups={s.groups} projects={s.projects} busy={busy} G={G} />
        ))}
      </Section>

      <Section label="Guests">
        <NewGuest busy={busy} groups={s.groups} onCreate={async (name, email, groups) => {
          const r = await U({ action: "create", name, email: email || undefined, groups }, `${name} added`);
          const inv = r?.invite as { url: string } | undefined;
          if (inv) setSecret({ title: `Invite link for ${name} (single use, 7 days)`, value: inv.url });
        }} />
        {s.guests.map((g) => (
          <GuestCard key={g.id} g={g} groups={s.groups} busy={busy} U={U} onSecret={setSecret} />
        ))}
      </Section>

      <Section label="Permissions">
        <p className="text-paper text-sm">What a guest&apos;s request may make an agent do. Empty cells inherit: a guest from the group default, the group default from the built-in one. Ask pauses for your approval; deny is blocked.</p>
        {s.groups.map((g) => (
          <Matrix key={g.id} g={g} guests={s.guests} actions={s.actions} builtin={s.builtin} busy={busy}
            onSet={(subject, perm, mode) => G({ action: "permission", gid: g.id, subject, perm, mode }, "Saved")} />
        ))}
      </Section>
    </div>
  );
}

function NewGroup({ busy, onCreate }: { busy: boolean; onCreate: (name: string) => void }) {
  const [name, setName] = useState("");
  return (
    <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (name.trim()) { onCreate(name.trim()); setName(""); } }}>
      <input className="field-input flex-1" placeholder="New group name" aria-label="New group name" value={name} onChange={(e) => setName(e.target.value)} />
      <button className="btn btn-primary" disabled={busy || !name.trim()}>Create group</button>
    </form>
  );
}

function GroupCard({ g, groups, projects, busy, G }: { g: Group; groups: Group[]; projects: AdminState["projects"]; busy: boolean; G: (b: Record<string, unknown>, done?: string) => Promise<unknown> }) {
  const [name, setName] = useState(g.name);
  const [rules, setRules] = useState(g.rules);
  const [extra, setExtra] = useState("");
  const known = new Map(projects.map((p) => [p.project, p]));
  const choices = [...new Set([...projects.filter((p) => !p.archived).map((p) => p.project), ...g.agents])];
  const toggle = (p: string) => G({ action: "agents", gid: g.id, projects: g.agents.includes(p) ? g.agents.filter((x) => x !== p) : [...g.agents, p] }, "Agents saved");
  return (
    <div className="card flex flex-col gap-3" data-group={g.id}>
      <div className="flex flex-wrap gap-2 items-center">
        <input className="field-input flex-1 min-w-48" aria-label="Group name" value={name} onChange={(e) => setName(e.target.value)} />
        <button type="button" className="btn btn-secondary" disabled={busy || name.trim() === g.name || !name.trim()} onClick={() => G({ action: "rename", gid: g.id, name: name.trim() }, "Renamed")}>Rename</button>
        <span className="mono text-sm text-paper">{g.id}</span>
      </div>
      <div>
        <p className="field__label">Agents</p>
        <div className="flex flex-wrap gap-2">
          {choices.map((p) => (
            <label key={p} className="chip-check">
              <input type="checkbox" checked={g.agents.includes(p)} disabled={busy} onChange={() => toggle(p)} />
              <span>{known.get(p)?.title ?? p}{known.has(p) ? "" : " (not set up yet)"}</span>
            </label>
          ))}
        </div>
        <form className="flex gap-2 mt-2" onSubmit={(e) => { e.preventDefault(); const k = extra.trim(); if (k) { G({ action: "agents", gid: g.id, projects: [...g.agents, k] }, "Agent added"); setExtra(""); } }}>
          <input className="field-input flex-1 mono" placeholder="Add by project key (it can come online later)" aria-label="Project key" value={extra} onChange={(e) => setExtra(e.target.value)} />
          <button className="btn btn-secondary" disabled={busy || !extra.trim()}>Add</button>
        </form>
      </div>
      <label className="field">
        <span className="field__label">Inside group (a subgroup shows nested in its parent in guests&apos; left nav)</span>
        <select className="field-input" value={g.parent_id ?? ""} disabled={busy} onChange={(e) => G({ action: "parent", gid: g.id, parent: e.target.value || null }, "Saved")}>
          <option value="">None (top level)</option>
          {groups.filter((x) => x.id !== g.id).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
        </select>
      </label>
      <label className="field">
        <span className="field__label">Default agent (gets messages that name nobody)</span>
        <select className="field-input" value={g.default_agent ?? ""} disabled={busy} onChange={(e) => G({ action: "default", gid: g.id, project: e.target.value || null }, "Default agent saved")}>
          <option value="">{g.agents.length === 1 ? `Only agent (${g.agents[0]})` : "None: unaddressed messages stay in the room"}</option>
          {g.agents.map((p) => <option key={p} value={p}>{known.get(p)?.title ?? p}</option>)}
        </select>
      </label>
      <label className="field">
        <span className="field__label">Group rules (only for this group&apos;s conversations; your global rules apply too)</span>
        <textarea className="field-input" rows={4} value={rules} onChange={(e) => setRules(e.target.value)} />
      </label>
      <div className="flex flex-wrap gap-2 items-center">
        <button type="button" className="btn btn-secondary" disabled={busy || rules === g.rules} onClick={() => G({ action: "rules", gid: g.id, rules }, "Rules saved")}>Save rules</button>
        <span className="text-sm text-paper">Members: {g.members.length ? g.members.map((m) => m.name + (m.status === "active" ? "" : ` (${m.status})`)).join(", ") : "none"}</span>
      </div>
      <div className="flex flex-wrap gap-2 items-center text-sm">
        {g.sync ? (g.sync.ok ? <span className="text-paper">Sent to the backend {when(g.sync.at)}</span> : <span className="err">Not sent to the backend: {g.sync.error}</span>) : <span className="text-paper">Not sent yet</span>}
        <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => G({ action: "sync", gid: g.id }, "Sent")}>Sync</button>
        <button type="button" className="btn btn-danger ml-auto" disabled={busy} onClick={() => { if (confirm(`Delete the group ${g.name}? Members lose access; the room's history is archived, the agents are untouched.`)) G({ action: "delete", gid: g.id }, "Group deleted"); }}>Delete group</button>
      </div>
    </div>
  );
}

function NewGuest({ busy, groups, onCreate }: { busy: boolean; groups: Group[]; onCreate: (name: string, email: string, groups: string[]) => void }) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [pick, setPick] = useState<string[]>([]);
  return (
    <form className="card flex flex-col gap-2" onSubmit={(e) => { e.preventDefault(); if (name.trim()) { onCreate(name.trim(), email.trim(), pick); setName(""); setEmail(""); setPick([]); } }}>
      <div className="flex flex-wrap gap-2">
        <input className="field-input flex-1 min-w-40" placeholder="Guest's name (their sender tag)" aria-label="Guest's name" value={name} onChange={(e) => setName(e.target.value)} />
        <input className="field-input flex-1 min-w-40" placeholder="Email (optional, for you)" aria-label="Email" value={email} onChange={(e) => setEmail(e.target.value)} />
      </div>
      <div className="flex flex-wrap gap-2">
        {groups.map((g) => (
          <label key={g.id} className="chip-check">
            <input type="checkbox" checked={pick.includes(g.id)} onChange={() => setPick(pick.includes(g.id) ? pick.filter((x) => x !== g.id) : [...pick, g.id])} />
            <span>{g.name}</span>
          </label>
        ))}
      </div>
      <button className="btn btn-primary self-start" disabled={busy || !name.trim()}>Add guest and make an invite link</button>
    </form>
  );
}

function GuestCard({ g, groups, busy, U, onSecret }: { g: Guest; groups: Group[]; busy: boolean; U: (b: Record<string, unknown>, done?: string) => Promise<Record<string, unknown> | null>; onSecret: (s: { title: string; value: string }) => void }) {
  const [tokName, setTokName] = useState(`${g.name}'s Claude`);
  const [tokGroups, setTokGroups] = useState<string[]>(g.groups);
  const [ttl, setTtl] = useState("");
  const name = (id: string) => groups.find((x) => x.id === id)?.name ?? id;
  return (
    <div className="card flex flex-col gap-3" data-guest={g.id}>
      <div className="flex flex-wrap gap-2 items-baseline">
        <span className="font-bold">{g.name}</span>
        <span className={g.status === "active" ? "text-paper text-sm" : "err text-sm"}>{g.status}</span>
        <span className="text-paper text-sm">last seen {when(g.last_seen)} · {g.passkeys} passkey{g.passkeys === 1 ? "" : "s"}{g.has_password ? " · password" : ""}{g.email ? ` · ${g.email}` : ""}</span>
      </div>
      <div className="flex flex-wrap gap-2">
        {groups.map((x) => (
          <label key={x.id} className="chip-check">
            <input type="checkbox" checked={g.groups.includes(x.id)} disabled={busy || g.status === "revoked"}
              onChange={() => U({ action: "groups", id: g.id, groups: g.groups.includes(x.id) ? g.groups.filter((y) => y !== x.id) : [...g.groups, x.id] }, "Groups saved")} />
            <span>{x.name}</span>
          </label>
        ))}
      </div>
      <div className="flex flex-wrap gap-2 items-center">
        <button type="button" className="btn btn-secondary" disabled={busy} onClick={async () => {
          const r = await U({ action: "invite", id: g.id }, "New invite link made");
          const inv = r?.invite as { url: string } | undefined;
          if (inv) onSecret({ title: `Invite link for ${g.name} (single use, 7 days; signing in with it resets their passkeys and password)`, value: inv.url });
        }}>{g.invite ? "Re-issue invite link" : "Make an invite link"}</button>
        {g.invite ? <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => U({ action: "revoke-invite", id: g.id }, "Invite link revoked")}>Revoke invite link</button> : null}
        {g.status === "active" ? <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => U({ action: "suspend", id: g.id }, `${g.name} suspended`)}>Suspend</button> : null}
        {g.status === "suspended" ? <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => U({ action: "reactivate", id: g.id }, `${g.name} reactivated`)}>Reactivate</button> : null}
        {g.status !== "revoked" ? <button type="button" className="btn btn-danger" disabled={busy} onClick={() => { if (confirm(`Revoke ${g.name}? Signed out everywhere; passkeys, password, invites, groups and agent tokens removed. Room history stays.`)) U({ action: "revoke", id: g.id }, `${g.name} revoked`); }}>Revoke</button> : null}
      </div>
      {g.invite ? <p className="text-paper text-sm">An invite link is open until {when(g.invite.expires_at)}.</p> : null}
      <div className="flex flex-col gap-2">
        <p className="field__label">Agent tokens (their own AI, through the MCP server: docs/guest-agent.md)</p>
        {g.tokens.map((t) => (
          <div key={t.id} className="flex flex-wrap gap-2 items-center text-sm" data-token={t.id}>
            <span className="font-bold">{t.name}</span>
            <span className={t.status === "active" ? "text-paper" : "err"}>{t.status}</span>
            <span className="text-paper">{t.groups.map(name).join(", ") || "no groups"} · last used {when(t.last_used)}{t.expires_at ? ` · expires ${when(t.expires_at)}` : ""}</span>
            {t.status === "active" ? <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => U({ action: "token-revoke", token: t.id }, "Token revoked")}>Revoke</button> : null}
          </div>
        ))}
        {g.status === "active" && g.groups.length ? (
          <form className="flex flex-wrap gap-2 items-center" onSubmit={async (e) => {
            e.preventDefault();
            const r = await U({ action: "token-create", id: g.id, name: tokName, groups: tokGroups.filter((x) => g.groups.includes(x)), ttlDays: ttl ? Number(ttl) : null }, "Token made");
            if (r?.token) onSecret({ title: `Agent token "${tokName}" (send it to ${g.name} for their AI's MCP settings)`, value: String(r.token) });
          }}>
            <input className="field-input" aria-label="Token name" value={tokName} onChange={(e) => setTokName(e.target.value)} />
            {g.groups.map((x) => (
              <label key={x} className="chip-check">
                <input type="checkbox" checked={tokGroups.includes(x)} onChange={() => setTokGroups(tokGroups.includes(x) ? tokGroups.filter((y) => y !== x) : [...tokGroups, x])} />
                <span>{name(x)}</span>
              </label>
            ))}
            <input className="field-input w-28" inputMode="numeric" placeholder="Days (blank: none)" aria-label="Expires after days" value={ttl} onChange={(e) => setTtl(e.target.value.replace(/\D/g, ""))} />
            <button className="btn btn-secondary" disabled={busy || !tokName.trim() || !tokGroups.some((x) => g.groups.includes(x))}>Add agent token</button>
          </form>
        ) : null}
      </div>
    </div>
  );
}

function Matrix({ g, guests, actions, builtin, busy, onSet }: { g: Group; guests: Guest[]; actions: string[]; builtin: Record<string, Mode>; busy: boolean; onSet: (subject: string, perm: string, mode: Mode | null) => void }) {
  const members = guests.filter((x) => x.groups.includes(g.id));
  const cols = [{ subject: "default", label: "Group default" }, ...members.map((m) => ({ subject: `guest:${m.id}`, label: m.name }))];
  const inherited = (subject: string, a: string): Mode => (subject === "default" ? builtin[a] : g.permissions.default?.[a] ?? builtin[a]);
  return (
    <div className="card overflow-x-auto" data-matrix={g.id}>
      <p className="font-bold mb-2">{g.name}</p>
      <table className="matrix">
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
    </div>
  );
}
