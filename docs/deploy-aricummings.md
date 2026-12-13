# Ari's instance on the unified stack (aetheris.aricummings.com)

How Ari's own Aetheris instance joins the aricummings.com deploy stack, the same way Lapboard did.
These changes live in two other repositories and are made by their own threads; this file is the
brief. Nothing here is specific to other people's installs (they use the root `docker-compose.yml`).

## Now (interim, 2026-12-13)

Until 2. is done, Ari's instance runs standalone on the web host: `/opt/aetheris-web` (compose
project `aetheris-web`, `.env` with SECRET_KEY, AETHERIS_APP_TOKEN, SETUP_TOKEN; image tag pinned
with `AETHERIS_TAG`, no updater), bound to `10.83.6.10:8189`. NPM host 65 (aetheris.aricummings.com)
forwards there with websockets on and `proxy_buffering off; proxy_read_timeout 1h;` (before: 8183,
the projects-web tenant). The brain VM's API listens on 0.0.0.0:8787 (`AETHERIS_API_HOST` in its
`aetheris.env`, `api.host` in config.yaml on both AriPC and the VM) with `AETHERIS_APP_TOKEN` set.
Copies of the web secrets, the app token and the setup token: `~/.local/share/aetheris-app-keys/`
on AriPC. Folding it into the stack (2.) means moving `/opt/aetheris-web`'s volume and `.env`
values over and stopping that project.

## 1. The orchestrator (aetheris repo, the aetheris thread)

- Merge branch `app-api` (clone `~/Projects/aetheris-app-backend`) and deploy as usual.
- Live config on the brain VM: `api.host: 0.0.0.0` (the API must answer on the VM's LAN address
  10.83.6.40 as well as Tailscale; it already requires `AETHERIS_API_TOKEN` off loopback), and a new
  `AETHERIS_APP_TOKEN=<openssl rand -hex 32>` in `aetheris.env`. Keep `api.worker_url` on Tailscale.
- Check from the web host: `curl -H "Authorization: Bearer $TOKEN" http://10.83.6.40:8787/app/v1/info`.
- Discord stays on for now (`discord.enabled: true`); it is switched off only once Ari has used the app.

## 2. The stack (aricummings.com repo `deploy/`, the aricummings-com thread)

A new service next to `lapboard-web`, mirroring its hardening:

```yaml
  # AETHERIS (repository 0xnullsect0r/aetheris-app): the web app of Ari's own instance, which is also
  # the project's website (AETHERIS_SITE=true). NPM sends aetheris.aricummings.com straight to
  # AETHERIS_BIND (Server-Sent Events: no buffering). It reaches the orchestrator on the LAN.
  aetheris-web:
    image: ${AETHERIS_WEB_IMAGE:-ghcr.io/0xnullsect0r/aetheris-web:latest}
    restart: unless-stopped
    init: true
    stop_grace_period: 30s
    read_only: true
    mem_limit: 768m
    pids_limit: 256
    cap_drop: [ALL]
    security_opt: ["no-new-privileges:true"]
    tmpfs: [/tmp]
    environment:
      SECRET_KEY: ${AETHERIS_SECRET_KEY:?set AETHERIS_SECRET_KEY in .env}
      PUBLIC_URL: https://aetheris.aricummings.com
      AETHERIS_SITE: "true"
      AETHERIS_API_URL: ${AETHERIS_API_URL:-http://10.83.6.40:8787}
      AETHERIS_APP_TOKEN: ${AETHERIS_APP_TOKEN:?set AETHERIS_APP_TOKEN in .env}
      SETUP_TOKEN: ${AETHERIS_SETUP_TOKEN:-}
      TRUST_PROXY: "true"
      COOKIE_SECURE: "true"
      TZ: America/Los_Angeles
      # The closed-test sign-up on /test goes to the shared tester system with the shared token.
      ARI_API_INTERNAL: http://api:8082
      SITE_API_TOKEN_FILE: /run/secrets/lapboard_admin_token   # or its own secret, see 3.
    secrets: [lapboard_admin_token]
    volumes:
      - aetheris_web_data:/data
    ports:
      - "${AETHERIS_BIND:-127.0.0.1:8189}:3000"
    networks:
      aetheris-api: {}
```

plus `aetheris_web_data` in `volumes:`, an `aetheris-api` network shared with `api`, the image in
`update.sh` (follow `:latest` like Lapboard's, copy `/data/aetheris-web.db` first, roll back on a
failed `GET /api/health`), and the volume in the nightly backup. `.env`: `AETHERIS_SECRET_KEY`,
`AETHERIS_APP_TOKEN` (the same value as on the brain VM), `AETHERIS_BIND=10.83.6.10:8189`.

NPM: proxy host for `aetheris.aricummings.com` (today host 64 → 8183) → `10.83.6.10:8189`,
websockets on, and in Advanced: `proxy_buffering off; proxy_read_timeout 1h;` (the live stream).

## 3. The tester system (aricummings.com `apps/api`)

Add `aetheris` to the tester projects like `lapboard`: platform android, Play opt-in
`https://play.google.com/apps/testing/dev.nullsect0r.aetheris`, group
`https://groups.google.com/g/aetheris-testers`, and accept `/internal/projects/aetheris/testers`
with the token the web app sends.

## 4. The old site

`apps/projects-web` tenant `aetheris` retires: aetheris.aricummings.com is now served by
`aetheris-web` (its landing page replaces the tenant's pages; `/how-it-works` and `/architecture`
can 308 to `/#what`). Its copy said "private Discord server": the new site never calls Aetheris
private. Update `packages/brand/projects.ts` line for aetheris if wanted ("status": "Android in
closed test").

## 5. First run

Open https://aetheris.aricummings.com/setup **before** the NPM host goes public, or set
`AETHERIS_SETUP_TOKEN` and give it to Ari. Ari makes the owner, adds a passkey, then pairs his phone
in Settings → Phones.
