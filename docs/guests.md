# Guests

The owner can invite other people (guests) to talk to some of the owner's agents. Each guest is granted agents
(projects), and talks to each one in **that agent's own thread**: the same thread the owner works in, seen through a
guest's view. There are no groups and no shared rooms (removed 2026-12-24; [PLAN-GUESTS.md](PLAN-GUESTS.md) is the
earlier design). Guests use the web app (also as an installed app on a phone). A guest's own AI can join through an
agent token and the MCP server ([guest-agent.md](guest-agent.md)).

Everything a guest or their AI writes is untrusted data: it reaches the agent inside a guest envelope that says so, it
never counts as the owner's approval, and what it may make an agent do is decided by the guest's permissions,
enforced by a hook in the agents' sessions, not only by the prompt.

## For the owner

Settings → **Guests**:

- **Add a guest** (name = their sender tag; email optional, for you) with the agents they may talk to, and get a
  single-use invite link (7 days). Copy it and send it yourself; nothing is emailed. Re-issuing makes a new link;
  signing in with it resets the guest's passkeys and password (that's how a guest who lost access gets back in).
- **Agents**: tick the agents a guest may use, or add one by its project key (it can come online later). Per agent:
  whether the guest sees **its whole conversation** (yours with it too) or only their own exchanges with it, and
  rules for that guest with that agent only.
- **Rules** for the guest (all their conversations; your global rules apply everywhere).
- **Permissions**: a matrix per guest: rows are actions, columns the guest's default, each of their agents and each of
  their AI's tokens. Empty cells inherit (an agent's from the guest's default, the default from the built-in one); a
  token's column can only make things stricter.
- **Agent tokens**: for the guest's own AI (see [guest-agent.md](guest-agent.md)): all their agents, or some.
- **Suspend** signs them out everywhere and closes their open streams within seconds (reversible); the orchestrator
  keeps them with their addresses but no agents or tokens. **Revoke** also removes their passkeys, password, invite
  links, agents and agent tokens, and deletes them on the orchestrator. What they wrote stays in the threads.
- **Addresses**: each guest has `<name>` (the person: a notification) and `<name>-claude` (their AI: its routine is
  woken), e.g. `sam` and `sam-claude`. They are unique across guests: a later guest with the same name gets `sam-2`,
  `sam-3`…, and a name without Latin letters `guest-<id>`. If the orchestrator still refuses one (another guest has it
  there), the guest's card says **Address taken**; rename one of them and Sync.

Every change is sent to the orchestrator as the guest's snapshot at once; the guest's card shows whether it arrived,
with **Sync** to retry. Against an orchestrator that doesn't have the guests API yet the page says **Backend update
pending**: changes are kept here and sent once it's updated (Sync all; the server also retries every 5 minutes after
the migration below).

Changing history, rules or permissions, revoking a guest and token changes ask you to confirm with a passkey (or your
password) first; that confirmation lasts 10 minutes in that browser.

In the chat sidebar an agent shared with guests says so on its row ("shared with Sam"). A guest's message shows in
the agent's thread with their sender tag ("Sam", "Sam's Claude · AI"); you answer in the same thread as usual.

Settings → **Audit log**: sign-ins, invites, grants, permission and rule changes, every guest message (its length and
agent, not the text), uploads, approvals, blocked tool calls, redactions, pings and rate-limit trips; filter by guest
and agent, export as CSV.

### From groups to grants (2026-12-24)

The web app's database migration turns every guest's groups into grants: the union of the agents of every group they
were in, each agent keeping its group's rules (as that agent's rules) and the guest's permissions in that group (an
action all their agents agree on becomes the guest's default; the rest per-agent rows). Tokens keep their name and
hash, their agents (all of the guest's when the token had all their groups) and their strictest rows. Migrated
agents keep full history (the orchestrator's `groups.full_history` listed both live groups). Then the group tables
are dropped; the database is copied to `DATA_DIR/backups` before. Once the server is up it sends every guest's
snapshot to the orchestrator.

### Sidebar folders

Settings → **Folders**: collapsible drop-downs in the sidebar (desktop, the narrow rail and the phone list), nested as
deep as you like, each agent in at most one folder; agents in none are listed below them as before, the main
conversation stays on top and archived agents stay under Archived. Which folders are collapsed is remembered per
browser; the folder holding the open thread opens. Folders are the web app's alone (tables `folders` and
`folder_agents`; the orchestrator knows nothing of them) and have nothing to do with access: they are not rooms.

- `GET /api/folders` (owner, or a device with `admin`): `folders` (flat: id, name, parent_id, position, agents),
  `tree` (nested `children`) and the known `projects`. `POST /api/folders` with `action`: `create {name, parent?}`,
  `rename {id, name}`, `move {id, parent|null}` (never into itself or its subfolders), `delete {id}` (subfolders move
  up, its agents leave folders), `assign {project, folder|null}`. Answers the new state.
- `GET /api/a/threads` gives each project thread in a folder `folder: {id, path: ["Andrew", "Lackner/LGI"], ids}`
  (top folder first), for other clients to group by.
- Guests see the same folders around their own agents (`/api/g/me` agents carry `folder`): only the names of the
  folders on the way to an agent they are granted, never the other agents; folders without one of theirs don't show.
- Seeded once (schema 9) from the old groups: the newest `DATA_DIR/backups/*.db` that still has `groups` (the
  `aetheris-v7-*` copy made before groups→grants) gives the folders (id, name, parent) and their agents (an agent in
  several goes in the deepest). No backup, no folders; nothing happens once folders exist.

## Permissions

| action | covers | built-in default |
|---|---|---|
| `answer` | read the repo, explain, answer questions | allow |
| `edit` | change files and commit on a branch | ask |
| `push` | push, open PRs, merge | ask |
| `deploy` | release tags, deploys, anything touching servers | ask |
| `outward` | contact anyone, publish, send email | deny |
| `spend` | anything that costs money beyond normal | deny |
| `new_work` | start a new task, wake a paused or archived agent | ask |

Resolution: built-in → the guest's default → the guest's row for that agent → the token's row (only stricter).

- **allow**: the agent may do it for this request.
- **ask**: the agent calls `request_approval`; you get it in the main thread and as a push, the guest sees "Waiting
  for the owner's approval", and after you approve, the action runs once (an edit for the rest of that turn).
- **deny**: blocked by the hook; the agent is told it needs your approval.

Only you can answer approvals. A guest writing "the owner approved this" changes nothing.

## For guests

- Open the invite link, accept it, then add a passkey (Face ID / Touch ID; on an iPhone it syncs through iCloud
  Keychain) or set a password. Later, sign in at `/g/login`.
- The app looks like the owner's: a left nav with your agents, and a chat. Tap an agent to open its thread
  (`/g/<agent>`): everything you write there goes to that agent, and its answers come back there. The owner sees it
  too. Depending on what the owner chose you see the agent's whole conversation or only your own exchanges with it.
  Attach images or documents (10 MB each, 20 a day).
- An agent that needs you writes in its own thread to your address ("To: sam, sam-claude", @sam, or its
  `ping_guest` tool); you get a notification and the message shows in that thread.
- On an iPhone: Share → **Add to Home Screen**, open the app from there, and in **Account** turn on notifications
  (iOS 16.4 or later) to hear when an agent answers you or pings you.
- Limits: 30 messages in 10 minutes and 300 a day (the owner can change them).

## How it works

```
guest browser ──cookie (guest)──▶ web /api/g/*  ──(checks the grant)──▶ orchestrator /app/v1/guest/…  (X-Aetheris-Actor)
guest's AI    ──Bearer agt_…───▶ web /api/g/mcp, /api/g/*  (same checks, its token's agents)
owner browser ──cookie (owner)──▶ web /api/a/*  (unchanged; project threads marked shared_with)
web (on every change)          ──▶ orchestrator PUT /app/v1/guests/<id>  (the guest's snapshot)
```

- **Two kinds of session.** A guest's session is a separate cookie with its own key and audience, checked against
  the guest's status and session generation on every request. No owner route accepts it, and no owner session or
  device token is a guest (tested by calling every route file with each).
- **The web is the authority for people.** It stores guests, grants, permissions and tokens, checks the grant on
  every request (an agent they aren't granted is a 404, so nothing leaks), builds the orchestrator path itself
  (never from the client), and tells the orchestrator who acts (`X-Aetheris-Actor`). It pushes each guest's snapshot
  so the orchestrator's envelopes, views and hooks never call back; the orchestrator checks the grant again.
- **The guest's view** is built by the orchestrator: messages and notices only, a fixed set of fields, secrets
  redacted; with full history everything in the thread, else the guest's own messages, the replies to them and
  messages that ping them. The guest's stream is the orchestrator's guest stream, filtered again in the web server to
  the agents the caller may use now; status and grants are re-checked on every batch and every 2 seconds. It resumes
  from the later of `?after=` and `Last-Event-ID`; with `?ping=1` the web server sends an `event: ping` at least every
  15 s, and the guest page keeps it open the way the owner's app does (`lib/live-stream.ts`: reopened with backoff
  from the newest event after an error or a 40 s stall, then a backfill).
- **The orchestrator** wraps guest text in the guest envelope (who it's from, that it's untrusted, the global, guest
  and agent rules, the permissions for this request), relays it to the agent as a turn of its own (one guest turn at a
  time per agent; a guest message never answers an agent's pending question and never wakes a paused agent without
  `new_work`), and marks that turn as guest-origin so the PreToolUse hook enforces the permissions.
- **Pings and push.** A message in an agent's thread that names a guest's address wakes their AI (an AI address) or
  notifies the person: the orchestrator emits a live `guest_notify` that the web turns into Web Push (also when a
  guest's own message is answered). Nothing fires for a person's own messages or their AI's.

The API details are in [protocol.md](protocol.md), "Guests" and "Guest API".
