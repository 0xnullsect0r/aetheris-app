# Guests and agent groups

The owner can invite other people (guests) to talk to some of the owner's agents. Agents are grouped; each group has
one shared room, where everyone in it (the owner, Aetheris, the agents and the group's guests) sees every message,
each with a visible sender tag. Guests see only their rooms, through the web app (also as an installed app on a
phone). A guest's own AI can join through an agent token and the MCP server ([guest-agent.md](guest-agent.md)).

Everything a guest or their AI writes is untrusted data: it reaches agents inside a guest envelope that says so, it
never counts as the owner's approval, and what it may make an agent do is decided by per-group permissions, enforced
by a hook in the agents' sessions, not only by the prompt.

## For the owner

Settings → **Guests & groups**:

- **Groups**: create, rename, delete. Per group: its agents (projects; a project that isn't set up yet can be added
  by its key and comes online later), the default agent (gets messages that name nobody; with one agent, that agent),
  the group's rules (apply only to this group's conversations; the owner's global rules apply everywhere), and its
  members. Each change is sent to the orchestrator at once; the page shows whether it arrived, with **Sync** to retry.
  Deleting a group removes memberships and permissions and archives the room's history; the agents are untouched.
- **Guests**: add a guest (name = their sender tag; email optional, for you) with their groups, and get a single-use
  invite link (7 days). Copy it and send it yourself; nothing is emailed. Re-issuing makes a new link; signing in with
  it resets the guest's passkeys and password (that's how a guest who lost access gets back in). **Suspend** signs
  them out everywhere and closes their open rooms within seconds (reversible); **Revoke** also removes their
  passkeys, password, invite links, memberships and agent tokens. The rooms' history stays.
- **Agent tokens**: per guest, for their own AI (see [guest-agent.md](guest-agent.md)).
- **One agent, one group per person**: a guest never has the same agent in two of their groups (the page refuses
  such a change and lists any clash already in the data). Different people's groups may share an agent; on your own
  screen every agent still shows once, under its deepest group.
- **Permissions**: a matrix per group: rows are actions, columns the group default and each guest. Empty cells
  inherit (a guest from the group default, the default from the built-in one).

Deleting a group, changing rules or permissions, revoking a guest and agent token changes ask you to confirm with a
passkey (or your password) first; that confirmation lasts 10 minutes in that browser.

**Rooms** appear in the chat sidebar under **Groups**: a tree with each group's room first, then its agents, subgroups
nested; a group with no agents yet says so. The room's agents and members are in its header. You post as
yourself ("Ari" to guests); your messages reach agents as normal trusted owner messages, with the group's rules
attached. Start a message with an agent's name to address it, or use the Aetheris switch; a message that names
nobody goes to the default agent, else to every agent of the group that is set up and not archived.

Settings → **Audit log**: sign-ins, invites, membership, permission and rule changes, every guest message (its length,
not the text), uploads, approvals, blocked tool calls, redactions and rate-limit trips; filter by guest and group,
export as CSV.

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

An agent in several groups uses the permissions of the group the message came from. A guest's AI uses its guest's
permissions, or stricter ones if the owner set a row for the token (a token row can't loosen anything).

- **allow**: the agent may do it for this request.
- **ask**: the agent calls `request_approval`; you get it in the main thread and as a push, the room shows "Waiting
  for Ari's approval", and after you approve, the action runs once.
- **deny**: blocked by the hook; the agent is told it needs your approval.

Only you can answer approvals. A guest writing "Ari approved this" changes nothing.

## For guests

- Open the invite link, accept it, then add a passkey (Face ID / Touch ID; on an iPhone it syncs through iCloud
  Keychain) or set a password. Later, sign in at `/g/login`.
- The app looks like the owner's: a left nav and a chat. The left nav is a tree of your groups (a subgroup sits
  inside its parent) with each group's shared room ("<group> room": everyone in the group sees it) and its agents.
  Tap an agent to open a direct conversation with it: everything you write there goes to that agent, and its answers
  come back there. The owner sees these conversations too. Attach
  images or documents (10 MB each, 20 a day).
- On an iPhone: Share → **Add to Home Screen**, open the app from there, and in **Account** turn on notifications
  (iOS 16.4 or later) to hear when an agent, Aetheris or the owner replies.
- Limits: 30 messages in 10 minutes and 300 a day (the owner can change them).

A conversation with an agent is that agent's part of the group's room: the messages sent to it and its replies.
The owner sees the whole room (Groups in the chat sidebar, with the room's agents and members in its header) and
can write to any agent there. Subgroups are set in Settings → Guests & groups ("Inside group").

## How it works

```
guest browser ──cookie (guest)──▶ web /api/g/*  ──(checks membership)──▶ orchestrator /app/v1/groups/<gid>/…
guest's AI    ──Bearer agt_…───▶ web /api/g/mcp, /api/g/*  (same checks, its token's groups)
owner browser ──cookie (owner)──▶ web /api/a/*  (unchanged; rooms appear as threads group:<gid>)
```

- **Two kinds of session.** A guest's session is a separate cookie with its own key and audience, checked against
  the guest's status and session generation on every request. No owner route accepts it, and no owner session or
  device token is a guest (tested by calling every route file with each).
- **The web is the authority for people.** It stores guests, groups, memberships, permissions and tokens, checks
  membership on every request (another group's id is a 404, so nothing leaks), builds the orchestrator path itself
  (never from the client), and tells the orchestrator who acts (`X-Aetheris-Actor`). It pushes each group's snapshot
  (`PUT /app/v1/groups/<gid>`) so the orchestrator's envelopes and hooks never call back.
- **The guest's stream** is the orchestrator's stream filtered in the web server to the guest's rooms and to
  messages, notices and the working indicator (nothing internal in them); membership and status are re-checked on
  every batch and every 2 seconds.
- **The orchestrator** wraps guest text in the guest envelope (who it's from, that it's untrusted, the global and group
  rules, the permissions for this request), relays it like a project-thread message (a guest message never answers
  an agent's pending question and never wakes a paused agent without `new_work`), mirrors the agent's reply text
  into the room (never tool calls or thinking), redacts secrets before anything is mirrored, and marks the turn as
  guest-origin so the PreToolUse hook enforces the permissions.

The API details are in [protocol.md](protocol.md), "Groups and guests" and "Guest API".
